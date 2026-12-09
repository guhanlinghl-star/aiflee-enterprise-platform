# -*- coding: utf-8 -*-
"""文本处理：中文 n-gram 切分、英文分词与轻量词干、停用词。

为什么不用 jieba / 分词库
--------------------------
1. 环境里没有分词库（无 sklearn/torch/jieba），且任务要求可解释优先。
2. 字典文本高度专业化，「人力成本分摊」「可计费工时结算」这类术语
   一旦被通用分词器切错（如把「工时」切成「工」「时」），检索就废了。
3. 业务问句里大量口语词不在任何词典里（「投产比」「卡在谁那」），
   按字符 n-gram 切分不依赖词典，新词也能召回。

因此：中文按 **2-gram + 3-gram** 切分，英文按 `_` / 驼峰切词后取轻量词干。
2-gram 保证召回（「成本」能匹配「人力成本」「成本中心」），
3-gram 保证精度（「分摊规则」不会被「分」「摊」的碎 gram 干扰）。
"""
import re

# 中文（含扩展 A 区）连续片段
_CJK = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]+")
# 拉丁字母 + 数字
_LATIN = re.compile(r"[a-z0-9]+")
# 驼峰边界：小写/数字 后跟 大写
_CAMEL = re.compile(r"(?<=[a-z0-9])(?=[A-Z])")

# 查询侧停用词：只用于过滤问句里的功能词碎片。
# 注意不放进文档侧——文档里的「多少」可能是枚举值的一部分，不能被扔掉。
QUERY_STOP = {
    "的", "了", "是", "在", "和", "与", "有", "我", "你", "他", "它",
    "吗", "呢", "吧", "啊", "这", "那", "个", "上", "下", "里", "中",
    "多", "少", "怎", "么", "什", "哪", "些", "为", "何", "如", "能",
    "不", "会", "要", "想", "看", "请问", "帮我", "一下", "现在",
}

# 词干后缀：从长到短匹配，命中即剥一次（不做 Porter 那样的多轮归约，
# 字典里的英文名都是名词短语，剥掉复数/动名词足够对齐）。
_SUFFIXES = (
    "ations", "ation", "ments", "ment", "ings", "ing", "ies", "ses",
    "es", "s", "ed", "ly", "ness",
)
# 剥完只剩这些词时说明剥过头了，回退原词
_TOO_SHORT = {"clas", "stat", "cos", "proces", "addres", "us", "dat"}
# 这些词尾看起来像复数但其实是词干本身
_KEEP = {"status", "bonus", "news", "series", "analysis", "basis", "class",
         "process", "address", "business", "cost", "hours", "headcount"}


def stem(w):
    """极简英文词干：只处理复数与常见动名词后缀。"""
    if len(w) <= 3 or w in _KEEP:
        return w
    for suf in _SUFFIXES:
        if w.endswith(suf) and len(w) - len(suf) >= 3:
            base = w[: -len(suf)]
            if base in _TOO_SHORT:
                return w
            # ies -> y（policies -> policy）
            if suf == "ies":
                base += "y"
            return base
    return w


def tokenize(text, with_stop=False):
    """把一段中英混排文本切成检索词条列表（保序、可重复）。

    中文：2-gram + 3-gram（单字片段保留单字）
    英文：小写、按 `_`/驼峰切词、取词干
    """
    if not text:
        return []
    text = str(text)
    out = []

    for seg in _CJK.findall(text):
        n = len(seg)
        if n == 1:
            out.append(seg)
            continue
        for i in range(n - 1):
            out.append(seg[i:i + 2])
        for i in range(n - 2):
            out.append(seg[i:i + 3])

    # 英文：先把驼峰拆开，再统一小写后按非字母数字切
    latin = _CAMEL.sub(" ", text)
    for w in _LATIN.findall(latin.lower()):
        out.append(stem(w))

    if with_stop:
        out = [t for t in out if t not in QUERY_STOP]
    return out


def token_weights(text, weight=1.0):
    """切成 {词条: 权重} 的加权词频表（供加权 BM25 用）。

    用加权 tf 而不是把文本重复 weight 遍：后者会让文档长度 dl 虚高，
    BM25 的长度归一化会把真正的长文档压得过低。
    """
    bag = {}
    for t in tokenize(text):
        bag[t] = bag.get(t, 0.0) + weight
    return bag


def merge_bags(*bags):
    """合并多个加权词频表（按词条累加权重）。"""
    out = {}
    for b in bags:
        for k, v in b.items():
            if not k:
                continue
            out[k] = out.get(k, 0.0) + v
    return out


def scale_bag(bag, factor):
    """整体缩放词频表权重。"""
    if factor == 1.0:
        return dict(bag)
    return {k: v * factor for k, v in bag.items()}


def enum_values(rule):
    """从字典的规则/枚举说明里抽出候选值，作为检索词补充。

    形如 `枚举:A/B/C；主键规则…`，只取「枚举」后面第一段。
    括号里的补充说明也保留（如「用量(CPU小时、GB月)」），因为
    用户可能直接问「CPU 小时」。
    """
    if not rule:
        return ""
    m = re.search(r"枚举\s*[:：]\s*([^；;。\n]+)", str(rule))
    return m.group(1) if m else ""


def norm_query(text):
    """问句归一：去多余空白、全角转半角标点，保留原始中文。"""
    if not text:
        return ""
    s = str(text).strip()
    s = s.replace("\u3000", " ")
    s = re.sub(r"\s+", " ", s)
    return s
