// data/reembed —— 用远端（本地 bge-m3）批量重算 chunk 向量；整库同模型，拒绝混用。
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const URL_ = (process.env.AIFLEE_EMBED_URL || 'http://127.0.0.1:8900/v1').replace(/\/$/, '');
const MODEL = process.env.AIFLEE_EMBED_MODEL_REMOTE || 'bge-m3';
const BATCH = Number(process.env.BATCH || 16);

const db = new DatabaseSync(resolve(ROOT, 'web/data/platform.db'));
const rows = db.prepare('SELECT chunk_id, text, model FROM doc_chunk WHERE embedding IS NOT NULL').all();
const upd = db.prepare('UPDATE doc_chunk SET embedding=?, model=? WHERE chunk_id=?');
let done = 0, dim = 0;
const t0 = Date.now();
for (let i = 0; i < rows.length; i += BATCH) {
  const batch = rows.slice(i, i + BATCH);
  const r = await fetch(`${URL_}/embeddings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: MODEL, input: batch.map((x) => x.text) }), signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error('嵌入失败 ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const d = await r.json();
  for (const item of d.data) {
    const vec = item.embedding;
    dim = vec.length;
    const row = batch[item.index];
    upd.run(JSON.stringify(vec.map((x) => +x.toFixed(6))), d.model || MODEL, row.chunk_id);
    done++;
  }
  if (done % 320 === 0) console.log('progress', done, '/', rows.length, Math.round((Date.now() - t0) / 1000) + 's');
}
console.log(JSON.stringify({ total: rows.length, done, dim, model: MODEL, seconds: Math.round((Date.now() - t0) / 1000) }));
