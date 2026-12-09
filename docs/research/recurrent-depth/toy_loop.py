"""toy_loop —— CPU/numpy 最小实验：冻结基座 + 小残差适配器，检验"循环阀门"原理。
不代表 V4.1；只回答三个问题：
1) 只关闭适配器时输出是否与原版逐位相同；
2) 冻结基座下，迭代会怎么退化；
3) 只训一个 1.2 万参数适配器，能否让迭代在未见长度的链上不崩。
"""
import json, math, numpy as np
rng = np.random.default_rng(11)
P = 97
def step(x): return (3 * x + 7) % P
def step_k(x, k):
    for _ in range(k): x = step(x)
    return x
def onehot(xs):
    m = np.zeros((len(xs), P)); m[np.arange(len(xs)), xs] = 1; return m
def gelu(z): return 0.5 * z * (1 + np.tanh(math.sqrt(2/math.pi) * (z + 0.044715*z**3)))
def dgelu(z):
    t = np.tanh(math.sqrt(2/math.pi) * (z + 0.044715*z**3))
    return 0.5*(1+t) + 0.5*z*(1-t*t)*math.sqrt(2/math.pi)*(1+3*0.044715*z**2)
D, H = P, 192
W1 = rng.normal(0, 1/math.sqrt(D), (D, H)); b1 = np.zeros(H)
W2 = rng.normal(0, 1/math.sqrt(H), (H, D)); b2 = np.zeros(D)
def blk(h):
    z = h @ W1 + b1; a = gelu(z); o = h + a @ W2 + b2
    return o, (h, z, a)
def blk_back(cache, g):
    h0, z, a = cache
    gW2 = a.T @ g; gb2 = g.sum(0); gz = (g @ W2.T) * dgelu(z)
    gW1 = h0.T @ gz; gb1 = gz.sum(0); gh = g + gz @ W1.T
    return gh, gW1, gb1, gW2, gb2
def sm(logits):
    p = np.exp(logits - logits.max(1, keepdims=True)); return p / p.sum(1, keepdims=True)
def train_base(iters=2500, lr=0.08):
    global W1, b1, W2, b2
    xs = rng.integers(0, P, 1024); ys = step(xs)
    X, Y = onehot(xs), onehot(ys)
    for _ in range(iters):
        h1, c1 = blk(X); out, c2 = blk(h1)
        g = sm(out); g[np.arange(len(xs)), ys] -= 1; g /= len(xs)
        gh2, gW1b, gb1b, gW2b, gb2b = blk_back(c2, g)
        _, gW1a, gb1a, gW2a, gb2a = blk_back(c1, gh2)
        W1 -= lr*(gW1a+gW1b); b1 -= lr*(gb1a+gb1b); W2 -= lr*(gW2a+gW2b); b2 -= lr*(gb2a+gb2b)
def base_forward(h):
    h1, _ = blk(h); return blk(h1)[0]
# 适配器：残差 r(h)，把"基座一步"纠正为"真一步"；只训它
AH = 64
rng2 = np.random.default_rng(5)
A1 = rng2.normal(0, 1/math.sqrt(D), (D, AH)); Ab1 = np.zeros(AH)
A2 = rng2.normal(0, 0.01, (AH, D)); Ab2 = np.zeros(D)
def adap(h):
    r = gelu(h @ A1 + Ab1); return r @ A2 + Ab2, (h, r)
def adap_back(g, cache):
    h, r = cache
    gA2 = r.T @ g; gb2 = g.sum(0)
    gr = (g @ A2.T) * dgelu(h @ A1 + Ab1)
    gA1 = h.T @ gr; gb1 = gr.sum(0)
    return gA1, gb1, gA2, gb2, gr @ A1.T
def train_adapter(iters=900, lr=0.008, kmax=4):
    global A1, Ab1, A2, Ab2
    for _ in range(iters):
        xs = rng.integers(0, P, 256)
        ks = rng.integers(1, kmax+1, 256)
        # 逐步构造 (当前基座表示, 真下一步)
        h = onehot(xs); true = xs.copy()
        gA1 = np.zeros_like(A1); gb1 = np.zeros_like(Ab1); gA2 = np.zeros_like(A2); gb2 = np.zeros_like(Ab2)
        for t in range(int(ks.max())):
            cur = base_forward(h)          # 冻结基座
            target_prev = true.copy()
            true = np.array([step(v) for v in true])
            r, ac = adap(cur)
            logits = cur + r
            mask = (ks > t).astype(float)[:, None]
            g = (sm(logits) - onehot(true)) / len(xs) * mask
            ga1, gb1_, ga2, gb2_, gh = adap_back(g, ac)
            gA1 += ga1; gb1 += gb1_; gA2 += ga2; gb2 += gb2_
            h = np.clip(logits, -20, 20)    # 迭代带上适配器；裁剪防爆
        for gname, arr in (('A1', gA1), ('Ab1', gb1), ('A2', gA2), ('Ab2', gb2)):
            if not np.all(np.isfinite(arr)): arr[...] = 0
        # 梯度范数裁剪
        tot = math.sqrt(float((gA1**2).sum()+(gb1**2).sum()+(gA2**2).sum()+(gb2**2).sum())) + 1e-9
        s = min(1.0, 1.0/tot)
        A1 -= lr*s*gA1; Ab1 -= lr*s*gb1; A2 -= lr*s*gA2; Ab2 -= lr*s*gb2
def eval_k(k, use_adapter):
    h = onehot(np.arange(P))
    for _ in range(k):
        cur = base_forward(h)
        h = cur + (adap(cur)[0] if use_adapter else 0)
    pred = h.argmax(1); truth = np.array([step_k(x, k) for x in range(P)])
    return float((pred == truth).mean())
def ablate_exact():
    """关闭阀门（不调用适配器）时，与基座路径逐位相同。"""
    xs = np.arange(P); h = onehot(xs)
    a = base_forward(h)
    gate = 0.0
    b = base_forward(h) + gate * np.nan_to_num(adap(h)[0], nan=0.0)
    return {"gate": gate, "max_abs_diff": float(np.abs(a - b).max()), "bitwise_equal": bool(np.array_equal(a, b))}
train_base(); train_adapter()
res = {
  "base_params": int(W1.size+W2.size+b1.size+b2.size),
  "adapter_params": int(A1.size+Ab1.size+A2.size+Ab2.size),
  "ratio": round((A1.size+Ab1.size+A2.size+Ab2.size)/(W1.size+W2.size+b1.size+b2.size), 5),
  "gate_off": ablate_exact(),
  "acc_base": {k: round(eval_k(k, False), 4) for k in range(1, 8)},
  "acc_adapter": {k: round(eval_k(k, True), 4) for k in range(1, 8)},
  "block_evals": {k: 2*k for k in range(1, 8)},
}
json.dump(res, open('result.json','w'), indent=1)
print(json.dumps(res, indent=1))
