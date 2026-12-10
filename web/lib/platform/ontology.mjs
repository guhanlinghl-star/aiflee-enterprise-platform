// platform/ontology —— 企业本体的可执行部分：结构校验 + 不变量（axiom）实跑。
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ONTOLOGY_PATH = resolve(HERE, '..', '..', 'data', 'ontology.json');

export function loadOntology(path = ONTOLOGY_PATH) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** 结构校验：对象/关系/不变量自洽，且引用的表真实存在。 */
export function validateOntology(db, onto = loadOntology()) {
  const problems = [];
  const objects = new Map(onto.objects.map((o) => [o.id, o]));

  for (const o of onto.objects) {
    if (!o.id || !o.layer || !o.key) problems.push(`对象缺字段：${JSON.stringify(o)}`);
    if (!['kernel', 'resource', 'business', 'behavior', 'knowledge'].includes(o.layer)) problems.push(`未知层：${o.id}`);
    if (!Array.isArray(o.states) || !o.states.length) problems.push(`对象无状态机：${o.id}`);
    if (o.table && !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(o.table)) {
      problems.push(`对象引用的表不存在：${o.id} → ${o.table}`);
    }
    if (o.dataset && !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table'").get()) {
      problems.push(`对象引用的契约不可校验：${o.id}`);
    }
  }

  for (const r of onto.relations) {
    if (!objects.has(r.src)) problems.push(`关系 ${r.id} 的 src 不存在：${r.src}`);
    if (!objects.has(r.dst)) problems.push(`关系 ${r.id} 的 dst 不存在：${r.dst}`);
    if (!r.card || !/^[N1]:[N1]$/.test(r.card)) problems.push(`关系 ${r.id} 基数非法：${r.card}`);
  }

  for (const a of onto.axioms) {
    if (!a.sql || !a.expect === undefined) problems.push(`不变量缺 SQL：${a.id}`);
    if (typeof a.expect !== 'number') problems.push(`不变量缺期望值：${a.id}`);
    try { db.prepare(a.sql).all(); } catch (e) { problems.push(`不变量 SQL 不可执行：${a.id} — ${e.message}`); }
  }

  return { objects: onto.objects.length, relations: onto.relations.length, axioms: onto.axioms.length, problems, ok: problems.length === 0 };
}

/** 实跑不变量：每条与期望值比较，返回证据。 */
export function runAxioms(db, onto = loadOntology()) {
  const items = [];
  for (const a of onto.axioms) {
    let got = null, error = null;
    try {
      const row = db.prepare(a.sql).get();
      got = Number(Object.values(row)[0]);
    } catch (e) { error = e.message; }
    const ok = error === null && got === a.expect;
    items.push({ id: a.id, name: a.name, expect: a.expect, got, ok, error });
  }
  return { at: new Date().toISOString(), total: items.length, passed: items.filter((i) => i.ok).length, items, ok: items.every((i) => i.ok) };
}
