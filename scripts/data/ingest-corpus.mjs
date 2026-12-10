// data/ingest-corpus —— 把真实文档（Markdown/文本）灌进知识库：这才是向量化的地基，不是模板语料。
import { DatabaseSync } from 'node:sqlite';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import crypto from 'node:crypto';
import { ingest } from '../../web/lib/knowledge/ingest.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOCS = process.env.CORPUS_DIR || '/Users/ghl/Projects/AI工作台/90-临时工作区/enterprise-platform';
const clean = process.argv.includes('--clean');

function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, out);
    else if (/\.(md|txt)$/i.test(f) && s.size > 200) out.push(p);
  }
  return out;
}

const files = walk(DOCS).concat(walk(resolve(ROOT, 'docs'))).concat([resolve(ROOT, 'README.md')]);
const db = new DatabaseSync(resolve(ROOT, 'web/data/platform.db'));
if (clean) {
  db.exec('DELETE FROM doc_chunk; DELETE FROM document; DELETE FROM kg_entity; DELETE FROM edge_bitemporal;');
  console.log('cleaned synthetic corpus');
}

let ok = 0, chunks = 0, ent = 0;
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  if (text.trim().length < 200) continue;
  // 用路径哈希做 document_id：base64 截断会让同目录文件撞成同一个 id（踩过）
  const id = 'DOC-' + crypto.createHash('sha1').update(f).digest('hex').slice(0, 12);
  try {
    const r = await ingest({ db, documentId: id, title: f.split('/').slice(-1)[0], text, acl: 'employee,*' });
    ok++; chunks += r.chunks; ent += r.entities;
    if (ok % 10 === 0) console.log('ingested', ok, 'files', chunks, 'chunks');
  } catch (e) { console.log('fail', f, String(e.message).slice(0, 80)); }
}
console.log(JSON.stringify({ files: files.length, ok, chunks, entities: ent }));
