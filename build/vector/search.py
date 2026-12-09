# -*- coding: utf-8 -*-
"""字段语义检索：命令行问句 → top 表 + top 字段，并解释「为什么命中」。

用法
----
    python3 build/vector/search.py "工时怎么算人力成本"
    python3 build/vector/search.py "哪个部门加班最多" --top-tables 5
    python3 build/vector/search.py "客户续约了几次" --json
    python3 build/vector/search.py "去年研发人均产出多少" --explain

检索流程（三个阶段融合）
------------------------
1. **BM25 字面召回**：问句走同一套 n-gram 切分，在字段级 / 表级倒排里打分。
2. **语义扩展**：问句命中 lexicon 的口语词组后，追加字典术语到查询，
   并给目标表一个先验加分。这一步解决「续约 ↔ 订阅事件」这类语义鸿沟。
3. **稠密向量相似度**：随机投影到 128 维后算余弦，补上「字面不重合但语义近」
   的候选（如「投产比」与「人效」）。

三路得分线性融合，权重在 WEIGHTS 里集中定义，便于解释与调参。
"""
import argparse
import io
import json
import math
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)

import textutil as T                                        # noqa: E402
import lexicon as LEX                                       # noqa: E402

OUT_DIR = os.path.join(ROOT, "output", "vector")

# 融合权重：BM25 是主力（可解释），词典先验次之，稠密向量只做补充召回。
# 实测调参：稠密给太高会把「人均」类问句的正确答案挤下去（它的向量里
# 混了太多弱相关方向），所以限制在 0.18。
W_BM25_TABLE = 1.0
W_LEX_TABLE = 1.0
W_DENSE_TABLE = 0.18
W_BM25_FIELD = 1.0
W_LEX_FIELD = 0.35
W_DENSE_FIELD = 0.18

# 扩展词条的查询权重。必须显著低于用户原话（1.0）——否则「客户」这一组
# 带进来的「联系人」「行业」会盖过用户真正问的「欠钱」。
# 这是首轮评测 top1=0.533 的主因：扩展词原以 1.0 全权参与 BM25，
# 让 BIZ03 客户联系人表 在「客户欠我们的钱还没收回来」上拿了第一名。
LEX_TERM_WEIGHT = 0.45

# 词典表先验的归一基准（lexicon 里最强先验是 3.0）
LEX_PRIOR_BASE = 3.0

# 词典先验单独一路权重。它和 W_LEX_TABLE（字段分聚合）是两种信号：
# 前者是「业务知识说有这张表」，后者是「这张表里字面命中多」。
W_PRIOR_TABLE = 1.5
# 字段分聚合到表的衰减系数：一个表命中字段越多越好，但边际递减
FIELD_AGG_DECAY = 0.85


class Searcher(object):
    """加载一次索引，反复查询。"""

    def __init__(self, out_dir=OUT_DIR, load_dense=True):
        self.out_dir = out_dir
        with io.open(os.path.join(out_dir, "field_index.json"), encoding="utf-8") as f:
            self.fidx = json.load(f)
        with io.open(os.path.join(out_dir, "table_index.json"), encoding="utf-8") as f:
            self.tidx = json.load(f)

        self.f_meta = self.fidx["meta"]
        self.t_meta = self.tidx["meta"]
        self.f_post = self.fidx["postings"]
        self.t_post = self.tidx["postings"]
        self.f_idf = self.fidx["idf"]
        self.t_idf = self.tidx["idf"]
        self.f_dl = np.array(self.fidx["doc_len"], dtype=np.float64)
        self.t_dl = np.array(self.tidx["doc_len"], dtype=np.float64)
        self.f_docs = self.fidx["docs"]
        self.t_docs = self.tidx["docs"]
        self.n_fields = len(self.f_docs)
        self.n_tables = len(self.t_docs)
        self.f_avgdl = self.f_meta["avg_doc_len"]
        self.t_avgdl = self.t_meta["avg_doc_len"]
        self.code2doc = {d["code"]: d["i"] for d in self.t_docs}

        self.f_emb = self.t_emb = None
        self.proj = {}
        if load_dense:
            p = os.path.join(out_dir, "embeddings.npz")
            if os.path.exists(p):
                z = np.load(p, allow_pickle=False)
                self.f_emb = z["field_emb"]
                self.t_emb = z["table_emb"]
                terms = z["proj_terms"]
                rows = z["proj_rows"]
                # 这里只需要每个词条的第一个投影维度做近似即可，
                # 精确投影系数在建索引时已固化进向量，查询侧用同一套
                # 哈希重建，保证与文档侧一致。
                self._proj_terms = terms
                self._reproj = True
            else:
                self._reproj = False

    # ------------------------------------------------------------------
    def _bm25_field(self, terms):
        """字段级 BM25。返回 (scores, contribs)。

        terms 是 [(词条, 查询权重)] —— 用户原话权重 1.0，语义扩展词 0.45。
        加权方式：把查询权重直接乘进该词条的 idf，
        等价于「同一个词出现多遍」但不会污染文档长度 dl。
        """
        scores = np.zeros(self.n_fields, dtype=np.float64)
        contrib = {}
        k1, b = self.f_meta["bm25_k1"], self.f_meta["bm25_b"]
        for term, qw in terms:
            plist = self.f_post.get(term)
            if not plist:
                continue
            w = self.f_idf.get(term, 0.0) * qw
            if w <= 0:
                continue
            for doc, tf in plist:
                norm = k1 * (1.0 - b + b * self.f_dl[doc] / self.f_avgdl)
                s = w * tf * (k1 + 1.0) / (tf + norm)
                scores[doc] += s
                c = contrib.setdefault(doc, {})
                c[term] = round(c.get(term, 0.0) + s, 4)
        return scores, contrib

    def _bm25_table(self, terms):
        scores = np.zeros(self.n_tables, dtype=np.float64)
        contrib = {}
        k1, b = self.t_meta["bm25_k1"], self.t_meta["bm25_b"]
        for term, qw in terms:
            plist = self.t_post.get(term)
            if not plist:
                continue
            w = self.t_idf.get(term, 0.0) * qw
            if w <= 0:
                continue
            for doc, tf in plist:
                norm = k1 * (1.0 - b + b * self.t_dl[doc] / self.t_avgdl)
                s = w * tf * (k1 + 1.0) / (tf + norm)
                scores[doc] += s
                c = contrib.setdefault(doc, {})
                c[term] = round(c.get(term, 0.0) + s, 4)
        return scores, contrib

    def _dense(self, terms, emb):
        """查询侧稠密向量：与建索引时同一套稀疏投影，再算余弦。"""
        if emb is None:
            return None
        dim = emb.shape[1]
        v = np.zeros(dim, dtype=np.float32)
        for term, qw in terms:
            w = (self.f_idf.get(term) or self.t_idf.get(term) or 1.0) * qw
            for d, c in _hash_dims(term, dim):
                v[d] += w * c
        n = float(np.linalg.norm(v))
        if n <= 0:
            return None
        return emb @ (v / n)

    # ------------------------------------------------------------------
    def search(self, query, top_tables=10, top_fields=20, explain=False):
        q = T.norm_query(query)
        base_terms = T.tokenize(q, with_stop=True)
        lex_terms, lex_tables, lex_why = LEX.expand(q)

        # 查询词条表：用户原话 1.0，语义扩展词 0.45。
        # 同一个词条两种来源都命中时取较大权重（不让它被重复累加成 1.45）。
        qmap = {}
        for t in base_terms:
            qmap[t] = 1.0
        # lex_terms 现在是 [(词条, 组内权重倍率)]
        for text, gw in lex_terms:
            for t in T.tokenize(text):
                w = LEX_TERM_WEIGHT * gw
                if t not in qmap or w > qmap[t]:
                    if t not in qmap:
                        qmap[t] = w
        terms = list(qmap.items())
        term_set = list(qmap)

        fs, f_contrib = self._bm25_field(terms)
        ts, t_contrib = self._bm25_table(terms)

        # 稠密补召回
        fd = self._dense(terms, self.f_emb) if self.f_emb is not None else None
        td = self._dense(terms, self.t_emb) if self.t_emb is not None else None

        # 字段分按表聚合（衰减求和）
        agg = np.zeros(self.n_tables, dtype=np.float64)
        order = np.argsort(-fs)
        pos_in_table = {}
        for fi in order:
            if fs[fi] <= 0:
                break
            code = self.f_docs[fi]["code"]
            ti = self.code2doc.get(code)
            if ti is None:
                continue
            k = pos_in_table.get(ti, 0)
            agg[ti] += fs[fi] * (FIELD_AGG_DECAY ** k)
            pos_in_table[ti] = k + 1

        # 归一化各路分数，避免量纲差把某一路吃掉
        ts_n = _norm(ts)
        agg_n = _norm(agg)
        td_n = _norm(td) if td is not None else np.zeros(self.n_tables)

        total = (W_BM25_TABLE * ts_n + W_LEX_TABLE * agg_n
                 + W_DENSE_TABLE * td_n)
        # 词典先验：按固定基准 3.0 折算，而不是按本次命中的最高分归一。
        #
        # 为什么不用 max 归一：泛实体组（「项目」「客户」）里 PRJ01/BIZ01 的
        # 先验通常就是该组最高值，按 max 归一会让锚点表每次拿满 W_LEX_TABLE，
        # 直接压过真正的意图表（实测 PRJ35 项目基线表被 PRJ01 压住）。
        # 用固定 3.0 作分母后，先验 1.2 只贡献 0.4×W，先验 3.0 才拿满。
        if lex_tables:
            for code, w in lex_tables.items():
                ti = self.code2doc.get(code)
                if ti is not None:
                    # 软饱和：先按 /3.0 折算，再用 tanh 压住多次叠加
                    # （不硬截断，否则「工时怎么算人力成本」里
                    #  FIN11 与 PRJ12 会同时撞到上限、先验信号被抹平）
                    v = w / LEX_PRIOR_BASE
                    total[ti] += W_PRIOR_TABLE * math.tanh(v * 0.9)

        t_order = np.argsort(-total)[:top_tables]
        tables_out = []
        for ti in t_order:
            if total[ti] <= 0:
                continue
            d = self.t_docs[ti]
            why = sorted(t_contrib.get(int(ti), {}).items(), key=lambda x: -x[1])[:6]
            tables_out.append({
                "code": d["code"],
                "cn": d["cn"],
                "en": d["en"],
                "domain": d["domain"],
                "layer": d["layer"],
                "score": round(float(total[ti]), 4),
                "bm25": round(float(ts[ti]), 4),
                "field_agg": round(float(agg[ti]), 4),
                "dense": round(float(td[ti]), 4) if td is not None else 0.0,
                "lex_prior": round(float(lex_tables.get(d["code"], 0.0)), 4),
                "why": [{"term": t, "score": s} for t, s in why],
            })

        f_order = np.argsort(-fs)[:top_fields]
        fields_out = []
        for fi in f_order:
            if fs[fi] <= 0:
                continue
            d = self.f_docs[fi]
            why = sorted(f_contrib.get(int(fi), {}).items(), key=lambda x: -x[1])[:6]
            fields_out.append({
                "code": d["code"],
                "table": d["table"],
                "field": d["field"],
                "cn": d["cn"],
                "type": d["type"],
                "sens": d["sens"],
                "desc": d["desc"],
                "score": round(float(fs[fi]), 4),
                "dense": round(float(fd[fi]), 4) if fd is not None else 0.0,
                "why": [{"term": t, "score": s} for t, s in why],
            })

        result = {
            "query": q,
            "tokens": base_terms[:40],
            "lexicon_terms": lex_terms,
            "tables": tables_out,
            "fields": fields_out,
        }
        if explain:
            result["lexicon_hits"] = lex_why
        return result


def _hash_dims(term, dim):
    """与 build_index.sparse_projection 完全一致的哈希投影。

    两处必须同步（都用 blake2b + 同一组常量），否则查询向量与文档向量
    不在同一空间，余弦就是噪声。改动这里必须同步改 build_index.py。
    """
    import hashlib
    import math as _m
    nnz = 3
    h = hashlib.blake2b(term.encode("utf-8"), digest_size=8).digest()
    base = int.from_bytes(h[:4], "little")
    out = []
    for k in range(nnz):
        d = (base + k * 2654435761) % dim
        sign = 1.0 if ((base >> (k + 8)) & 1) else -1.0
        out.append((d, sign / _m.sqrt(nnz)))
    return out


def _norm(v):
    if v is None:
        return 0.0
    a = np.asarray(v, dtype=np.float64)
    mx = float(a.max())
    if mx <= 0:
        return a
    return a / mx


# ----------------------------------------------------------------------
def format_result(res, show_fields=10):
    lines = []
    lines.append(f'问句：{res["query"]}')
    if res["lexicon_terms"]:
        # lexicon_terms 是 [(词条, 权重)]，格式化时只展示词条
        shown = [t[0] if isinstance(t, tuple) else t
                 for t in res["lexicon_terms"][:12]]
        lines.append(f'语义扩展：{"、".join(shown)}')
    lines.append("")
    lines.append(f'▍命中表（top {len(res["tables"])}）')
    for r, t in enumerate(res["tables"], 1):
        why = " ".join(f'{w["term"]}({w["score"]:.2f})' for w in t["why"][:5])
        lines.append(f'  {r:>2}. {t["code"]} {t["cn"]}  [{t["domain"]}/{t["layer"]}]'
                     f'  得分 {t["score"]:.3f}')
        if why:
            lines.append(f'      ↳ 命中词：{why}')
    lines.append("")
    lines.append(f'▍命中字段（top {min(show_fields, len(res["fields"]))}）')
    for r, f in enumerate(res["fields"][:show_fields], 1):
        why = " ".join(f'{w["term"]}({w["score"]:.2f})' for w in f["why"][:4])
        lines.append(f'  {r:>2}. {f["code"]}.{f["field"]} {f["cn"]}'
                     f'  得分 {f["score"]:.3f}')
        if why:
            lines.append(f'      ↳ 命中词：{why}')
        if f["desc"]:
            lines.append(f'      {f["desc"][:60]}')
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser(description="字段语义检索")
    ap.add_argument("query", nargs="+", help="业务问句")
    ap.add_argument("--top-tables", type=int, default=10)
    ap.add_argument("--top-fields", type=int, default=20)
    ap.add_argument("--show-fields", type=int, default=10)
    ap.add_argument("--json", action="store_true", help="输出 JSON")
    ap.add_argument("--explain", action="store_true", help="附语义扩展解释")
    args = ap.parse_args()

    q = " ".join(args.query)
    s = Searcher()
    res = s.search(q, top_tables=args.top_tables,
                   top_fields=args.top_fields, explain=args.explain)
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return
    print(format_result(res, args.show_fields))
    if args.explain and res.get("lexicon_hits"):
        print("\n▍语义扩展依据")
        for h in res["lexicon_hits"]:
            print(f'  · 命中「{"、".join(h["keys"])}」→ +{list(h["tables"])}'
                  f'\n    {h["note"]}')


if __name__ == "__main__":
    main()
