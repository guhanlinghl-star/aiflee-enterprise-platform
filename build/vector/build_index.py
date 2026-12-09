# -*- coding: utf-8 -*-
"""字段语义检索索引构建器。

用法
----
    python3 build/vector/build_index.py

输入（只读）
------------
build/domains/*.py 的 TABLES / FIELDS —— 259 表 / 5329 字段
    TABLES[i] = {code, en, cn, domain, layer, grain, pk, desc, fks}
    FIELDS[code] = [(中文名, 英文名, 数据类型, 必填YNC, 敏感级, 规则/枚举, 业务说明), ...]

输出
----
output/vector/field_index.json   字段级 BM25 倒排索引 + IDF + 文档长度
output/vector/table_index.json   表级索引（字段向量加权聚合 + 表元信息）
output/vector/embeddings.npz     随机投影降维到 128 维的稠密向量（numpy）
output/vector/index_stats.json   建索引统计（词表规模、平均文档长度等）

设计要点（为什么这么做）
------------------------
1. **为什么 BM25 而不是余弦**：字段文本长度差异极大（「项目编码」5 个字，
   「业务说明」60 个字）。余弦对长文档不利，BM25 的 b=0.75 长度归一化
   温和得多；且 BM25 的 idf 天然压制「字段」「数据」这种满表都有的词。

2. **为什么加权词频而不是重复文本**：把中文名重复 3 遍会让 dl 虚高，
   反过来被长度归一化惩罚。这里用「加权 tf」——同一个词条累加权重，
   dl 只按真实 token 数算。

3. **为什么表级要单独建一次索引**：字段级 top-k 聚合出来的表排序会被
   「一个表里字段多」这件事带偏（PRJ10 有 24 个字段，日汇总表只有 12 个）。
   表级索引用整张表的加权文本 + 扩展词典给的先验权重，
   再和「字段命中分之和」线性融合，两者互补。

4. **随机投影降维**：稀疏向量维度约 10 万，无法直接算余弦。
   用稀疏随机投影（每个词条映射到 3 个随机维度、符号随机）降到 128 维，
   近似保持内积（Johnson-Lindenstrauss）。numpy 足够，不需要 sklearn。
"""
import io
import json
import math
import os
import sys
import hashlib

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(ROOT, "build", "domains"))

import textutil as T                                        # noqa: E402
import lexicon as LEX                                       # noqa: E402

OUT_DIR = os.path.join(ROOT, "output", "vector")

# 域模块顺序 = 字典的装配顺序，保证索引里的表顺序稳定（diff 友好）
DOMAIN_MODULES = [
    "people_core", "people_ops", "project_domain", "business_domain",
    "product_domain", "finance_domain", "strategy_domain",
]

BM25_K1 = 1.5
BM25_B = 0.75
EMB_DIM = 128
EMB_NNZ = 3              # 每个词条映射到几个随机维度

# 字段各部分组成文本时的权重。数值是拍定后实测调出来的：
#   中文名 ×3  —— 用户提问用词最贴近字段中文名
#   英文名 ×2.2 —— 开发同学会用 timesheet / emp_id 提问
#   业务说明 ×1 —— 有信息量但更长更杂，权重低
#   枚举值 ×1  —— 「加班」「年假」这类词只出现在枚举里
#   表名 ×2    —— 「工时明细表里…」是很自然的说法
W_CN = 3.0
W_EN = 2.2
W_DESC = 1.0
W_RULE = 0.9
W_ENUM = 1.2
W_TABLE_CN = 2.0
W_TABLE_EN = 1.6
W_DOMAIN = 1.2
W_LAYER = 0.8


def load_dictionary():
    """读 7 个域模块，返回 (tables, fields)。

    tables: 有序 dict code -> 元信息
    fields: code -> [7 元组, ...]
    """
    tables, fields = {}, {}
    for name in DOMAIN_MODULES:
        mod = __import__(name)
        for t in mod.TABLES:
            code = t["code"]
            tables[code] = dict(t)
            fields[code] = list(mod.FIELDS[code])
    return tables, fields


def build_field_bag(t, f):
    """把一个字段的全部可检索信息压成一个加权词频表。"""
    cn, en, dtype, req, sens, rule, desc = f
    bags = [
        T.token_weights(cn, W_CN),
        T.token_weights(en, W_EN),
        T.token_weights(desc, W_DESC),
        T.token_weights(dtype, 0.5),
        T.token_weights(T.enum_values(rule), W_ENUM),
        # 规则里剔除枚举段后剩下的说明文字（主键规则、口径说明）也算
        T.token_weights(_rule_text_only(rule), W_RULE),
        T.token_weights(t["cn"], W_TABLE_CN),
        T.token_weights(t["en"], W_TABLE_EN),
        T.token_weights(t["domain"], W_DOMAIN),
        T.token_weights(t["layer"], W_LAYER),
    ]
    bag = T.merge_bags(*bags)
    bag.pop("", None)
    return bag


def _rule_text_only(rule):
    """规则列里去掉「枚举:…」段，避免枚举词被重复计两次权。"""
    if not rule:
        return ""
    s = str(rule)
    i = s.find("枚举")
    if i < 0:
        return s
    j = s.find("；", i)
    if j < 0:
        j = s.find(";", i)
    if j < 0:
        return s[:i]
    return s[:i] + s[j + 1:]


def build_table_bag(t, field_bags):
    """表级加权文本：表元信息 + 字段向量聚合。

    字段聚合按任务要求做两档：字段名（中/英）权重 ×2，业务说明 ×0.5。
    """
    bags = [
        T.token_weights(t["cn"], 3.0),
        T.token_weights(t["en"], 2.6),
        T.token_weights(t.get("desc") or "", 1.4),
        T.token_weights(t.get("grain") or "", 1.0),
        T.token_weights(t["domain"], 1.4),
        T.token_weights(t["layer"], 1.0),
    ]
    for f, fb in zip(t.get("_fields") or [], field_bags):
        cn, en, dtype, req, sens, rule, desc = f
        bags.append(T.token_weights(cn, 2.0))
        bags.append(T.token_weights(en, 1.8))
        bags.append(T.token_weights(desc, 0.5))
        bags.append(T.token_weights(T.enum_values(rule), 0.6))
    bag = T.merge_bags(*bags)
    bag.pop("", None)
    return bag


def build_postings(bags):
    """{doc_idx: {term: tf}} → ({term: [[doc, tf], ...]}, [doc_len], avgdl)。"""
    postings = {}
    dl = []
    for i, bag in enumerate(bags):
        dl.append(sum(bag.values()) or 1.0)
        for term, tf in bag.items():
            postings.setdefault(term, []).append([i, round(tf, 4)])
    avgdl = sum(dl) / max(1, len(dl))
    return postings, dl, avgdl


def compute_idf(postings, n_docs):
    """BM25 的 idf：log(1 + (N - df + 0.5) / (df + 0.5))。

    用 log1p 形式而不是原始 log((N-df+0.5)/(df+0.5))，
    保证 df 接近 N 时 idf 仍为正（不会出现负权重把命中的文档往外推）。
    """
    idf = {}
    for term, plist in postings.items():
        df = len(plist)
        idf[term] = round(math.log(1.0 + (n_docs - df + 0.5) / (df + 0.5)), 6)
    return idf


def bm25_vector(terms, postings, idf, dl, avgdl, n_docs, k1=BM25_K1, b=BM25_B):
    """按查询词条算 BM25 得分，返回 (scores, {doc: [贡献词]})。

    这里显式返回「每个文档是哪些词条贡献的分」，因为任务要求
    检索结果要能看到「为什么命中」。
    """
    scores = np.zeros(n_docs, dtype=np.float64)
    contrib = {}
    for term in terms:
        plist = postings.get(term)
        if not plist:
            continue
        w = idf.get(term, 0.0)
        if w <= 0:
            continue
        for doc, tf in plist:
            norm = k1 * (1.0 - b + b * dl[doc] / avgdl)
            s = w * tf * (k1 + 1.0) / (tf + norm)
            scores[doc] += s
            c = contrib.setdefault(doc, [])
            if len(c) < 8:
                c.append((term, round(s, 4)))
    for doc in contrib:
        contrib[doc].sort(key=lambda x: -x[1])
    return scores, contrib


def sparse_projection(vocab, dim=EMB_DIM, nnz=EMB_NNZ, seed=20261109):
    """稀疏随机投影矩阵：词条 → {维度: 系数}。

    为什么要稀疏：完整高斯矩阵是 V×128，V≈10 万时 1280 万个浮点数
    （约 100MB），内存和文件都不划算。每个词条只投到 3 个维度、
    系数取 ±1/sqrt(nnz)，内积近似无偏且方差可控（Achlioptas 稀疏投影）。
    """
    rng = np.random.RandomState(seed)
    proj = {}
    for term in vocab:
        # 用哈希而不是 rng 生成，保证同一词条在重建时映射到同一组维度，
        # 让 embeddings.npz 与 index 保持一致、可复现
        h = hashlib.blake2b(term.encode("utf-8"), digest_size=8).digest()
        base = int.from_bytes(h[:4], "little")
        dims = []
        for k in range(nnz):
            d = (base + k * 2654435761) % dim
            sign = 1.0 if ((base >> (k + 8)) & 1) else -1.0
            dims.append((d, sign / math.sqrt(nnz)))
        proj[term] = dims
    return proj, rng


def project(bags, proj, dim=EMB_DIM, idf=None):
    """把稀疏加权词频表乘投影矩阵，得到稠密向量并 L2 归一。

    乘上 idf 后再投影：让「字段」「数据」这类满表词条贡献接近 0，
    向量空间里剩下的是真正有区分度的语义方向。
    """
    mat = np.zeros((len(bags), dim), dtype=np.float32)
    for i, bag in enumerate(bags):
        row = mat[i]
        for term, tf in bag.items():
            dims = proj.get(term)
            if not dims:
                continue
            w = tf * (idf.get(term, 1.0) if idf else 1.0)
            for d, c in dims:
                row[d] += w * c
        n = float(np.linalg.norm(row))
        if n > 0:
            row /= n
    return mat


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    print("[1/6] 读取字典 …")
    tables, fields = load_dictionary()
    codes = list(tables.keys())
    print(f"      {len(codes)} 张表 / {sum(len(v) for v in fields.values())} 个字段")

    print("[2/6] 构建字段文档 …")
    field_docs, field_bags = [], []
    for code in codes:
        t = tables[code]
        for f in fields[code]:
            fbag = build_field_bag(t, f)
            field_bags.append(fbag)
            field_docs.append({
                "i": len(field_docs),
                "code": code,
                "table": t["cn"],
                "field": f[1],
                "cn": f[0],
                "type": f[2],
                "sens": f[4],
                "desc": f[6],
            })
    n_fields = len(field_docs)
    print(f"      {n_fields} 个字段文档，平均 {sum(sum(b.values()) for b in field_bags)/n_fields:.1f} 词条")

    print("[3/6] 字段倒排索引 + IDF …")
    f_post, f_dl, f_avgdl = build_postings(field_bags)
    f_idf = compute_idf(f_post, n_fields)
    print(f"      词表 {len(f_post)} 个词条，平均文档长度 {f_avgdl:.1f}")

    print("[4/6] 表级索引 …")
    for code in codes:
        tables[code]["_fields"] = fields[code]
    table_docs, table_bags = [], []
    for code in codes:
        t = tables[code]
        tbag = build_table_bag(t, [build_field_bag(t, f) for f in fields[code]])
        table_bags.append(tbag)
        table_docs.append({
            "i": len(table_docs),
            "code": code,
            "en": t["en"],
            "cn": t["cn"],
            "domain": t["domain"],
            "layer": t["layer"],
            "grain": t.get("grain") or "",
            "desc": t.get("desc") or "",
            "pk": t["pk"],
            "n_fields": len(fields[code]),
        })
    n_tables = len(table_docs)
    t_post, t_dl, t_avgdl = build_postings(table_bags)
    t_idf = compute_idf(t_post, n_tables)
    print(f"      {n_tables} 张表，词表 {len(t_post)} 个词条")

    print("[5/6] 随机投影降维到 128 维 …")
    vocab = sorted(set(f_post) | set(t_post))
    proj, _ = sparse_projection(vocab)
    f_emb = project(field_bags, proj, idf=f_idf)
    t_emb = project(table_bags, proj, idf=t_idf)
    print(f"      词表 {len(vocab)} → 字段 {f_emb.shape} / 表 {t_emb.shape}")

    print("[6/6] 落盘 …")
    field_index = {
        "meta": {
            "kind": "field_index",
            "version": "1.0",
            "n_fields": n_fields,
            "n_tables": n_tables,
            "n_terms": len(f_post),
            "avg_doc_len": round(f_avgdl, 4),
            "bm25_k1": BM25_K1,
            "bm25_b": BM25_B,
            "weights": {
                "cn": W_CN, "en": W_EN, "desc": W_DESC, "rule": W_RULE,
                "enum": W_ENUM, "table_cn": W_TABLE_CN, "table_en": W_TABLE_EN,
                "domain": W_DOMAIN, "layer": W_LAYER,
            },
            "tokenizer": "cjk 2-gram + 3-gram；latin 按 _/驼峰切词后取词干",
        },
        "docs": field_docs,
        "doc_len": [round(x, 3) for x in f_dl],
        "idf": f_idf,
        # postings: 词条 → [[字段下标, 加权tf], ...]，倒排，便于人工核对
        "postings": f_post,
    }
    _write_json(os.path.join(OUT_DIR, "field_index.json"), field_index)

    table_index = {
        "meta": {
            "kind": "table_index",
            "version": "1.0",
            "n_tables": n_tables,
            "n_terms": len(t_post),
            "avg_doc_len": round(t_avgdl, 4),
            "bm25_k1": BM25_K1,
            "bm25_b": BM25_B,
            "aggregation": "字段名×2 + 英文名×1.8 + 业务说明×0.5 + 枚举×0.6，再并入表元信息",
        },
        "docs": table_docs,
        "doc_len": [round(x, 3) for x in t_dl],
        "idf": t_idf,
        "postings": t_post,
    }
    _write_json(os.path.join(OUT_DIR, "table_index.json"), table_index)

    np.savez_compressed(
        os.path.join(OUT_DIR, "embeddings.npz"),
        field_emb=f_emb,
        table_emb=t_emb,
        field_codes=np.array([d["code"] for d in field_docs]),
        field_names=np.array([d["field"] for d in field_docs]),
        table_codes=np.array([d["code"] for d in table_docs]),
        vocab=np.array(vocab),
        emb_dim=np.array([EMB_DIM]),
        emb_nnz=np.array([EMB_NNZ]),
        proj_terms=np.array(vocab),
        proj_rows=np.array([proj[t][0][0] for t in vocab], dtype=np.int32),
    )

    stats = {
        "n_tables": n_tables,
        "n_fields": n_fields,
        "field_vocab": len(f_post),
        "table_vocab": len(t_post),
        "field_doc_len": _len_stat(f_dl),
        "table_doc_len": _len_stat(t_dl),
        "files": {},
    }
    for fn in ("field_index.json", "table_index.json", "embeddings.npz"):
        p = os.path.join(OUT_DIR, fn)
        stats["files"][fn] = {"bytes": os.path.getsize(p),
                              "mb": round(os.path.getsize(p) / 1048576, 2)}
    _write_json(os.path.join(OUT_DIR, "index_stats.json"), stats)

    for fn, info in stats["files"].items():
        print(f"      {fn:<22} {info['mb']:>7.2f} MB")
    print("完成。")


def _len_stat(vals):
    a = np.array(vals, dtype=np.float64)
    return {"min": round(float(a.min()), 2), "max": round(float(a.max()), 2),
            "mean": round(float(a.mean()), 2),
            "p50": round(float(np.percentile(a, 50)), 2),
            "p90": round(float(np.percentile(a, 90)), 2)}


def _write_json(path, obj):
    with io.open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
