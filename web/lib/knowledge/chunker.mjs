// knowledge/chunker —— 结构感知分块：标题/条款/表格成块，保留父标题路径与内容哈希。
import crypto from 'node:crypto';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

/** 按 Markdown 结构切块；无结构时按段落聚合到目标长度。 */
export function chunkDocument({ text, maxTokens = 600, overlap = 0.15 }) {
  const lines = String(text || '').split(/\r?\n/);
  const blocks = [];
  let cur = { heading: '', path: [], lines: [] };
  const push = () => {
    const body = cur.lines.join('\n').trim();
    if (body) blocks.push({ heading: cur.heading, path: cur.path.slice(), text: body });
    cur = { heading: cur.heading, path: cur.path.slice(), lines: [] };
  };
  for (const line of lines) {
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      push();
      const level = h[1].length;
      cur.path = cur.path.slice(0, level - 1);
      while (cur.path.length < level - 1) cur.path.push('');
      cur.path[level - 1] = h[2].trim();
      cur.heading = h[2].trim();
      cur.lines.push(line);
      continue;
    }
    if (/^\|/.test(line) || /^\s*[-*]\s+/.test(line)) { cur.lines.push(line); continue; }
    if (/^\s*$/.test(line) && cur.lines.length > 8) { push(); continue; }
    cur.lines.push(line);
  }
  push();

  // 超长块二次切分（滑窗重叠）
  const out = [];
  for (const b of blocks) {
    const tokens = Math.ceil(b.text.length / 2);
    if (tokens <= maxTokens) { out.push(b); continue; }
    const size = Math.max(200, Math.floor(maxTokens * 2));
    const step = Math.max(120, Math.floor(size * (1 - overlap)));
    for (let i = 0; i < b.text.length; i += step) {
      out.push({ heading: b.heading, path: b.path, text: b.text.slice(i, i + size) });
      if (i + size >= b.text.length) break;
    }
  }
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const seen = new Set();
  const chunks = [];
  for (const b of out) {
    const text = norm(b.text);
    if (!text) continue;
    const h = sha(text);
    if (seen.has(h)) continue;   // 同文档内去重
    seen.add(h);
    chunks.push({ seq: chunks.length, heading: b.heading, path: b.path.filter(Boolean).join(' > '), text, tokens: Math.ceil(text.length / 2), content_hash: h });
  }
  return chunks;
}
