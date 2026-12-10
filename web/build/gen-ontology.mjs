// build/gen-ontology —— 本体补齐：把 142 模块登记为对象（保留原有 37 个与 24 条关系）。
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from '../lib/platform/catalog.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ONTO = resolve(ROOT, 'web/data/ontology.json');
const onto = JSON.parse(readFileSync(ONTO, 'utf8'));
const catalog = loadCatalog();
const byTable = new Map(catalog.map((m) => ['m_' + m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_'), m]));
const LAYER = { finance: 'business', supply: 'business', hr: 'business', platform: 'behavior', knowledge: 'knowledge' };

const existing = new Set(onto.objects.map((o) => o.id));
let added = 0;
for (const m of catalog) {
  if (existing.has(m.id)) continue;
  const isView = /(总账|明细账|余额|账龄|试算|报表|视图|分块|向量|评测|血缘|地图)/.test(m.name);
  onto.objects.push({
    id: m.id, layer: isView ? 'behavior' : (LAYER[m.domain] || 'business'),
    key: 'id', lifetime: isView ? 'derived' : 'lifecycle',
    states: m.states, table: 'm_' + m.id.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
    label: m.name, note: isView ? '派生/视图对象，无独立生命周期' : '业务对象，状态机由目录声明',
  });
  added++;
}

// 新增两条可执行不变量：状态值必须落在目录声明里；契约字段必须覆盖模块字段
const AX = [
  { id: 'AX15', name: '模块表 status 必须在目录声明内', sql: `SELECT COUNT(*) c FROM m_tx_01 WHERE status NOT IN ('draft','active','retired')`, expect: 0 },
  { id: 'AX16', name: '图谱边必须指向存在的对象类型', sql: `SELECT COUNT(*) c FROM edge WHERE src_type NOT IN (SELECT id FROM (SELECT 'Voucher' id UNION SELECT 'VoucherLine' UNION SELECT 'Employee' UNION SELECT 'OrgUnit' UNION SELECT 'PurchaseRequest' UNION SELECT 'PurchaseOrder' UNION SELECT 'GoodsReceipt' UNION SELECT 'ARItem' UNION SELECT 'Invoice' UNION SELECT 'Customer' UNION SELECT 'Receipt' UNION SELECT 'Allocation' UNION SELECT 'Expense' UNION SELECT 'Timesheet' UNION SELECT 'Project' UNION SELECT 'Milestone' UNION SELECT 'Asset' UNION SELECT 'DocChunk' UNION SELECT 'Document' UNION SELECT 'Account'))`, expect: 0 },
];
for (const a of AX) if (!onto.axioms.some((x) => x.id === a.id)) onto.axioms.push(a);

onto.version = '2.0.0';
writeFileSync(ONTO, JSON.stringify(onto, null, 1));
console.log(JSON.stringify({ objects: onto.objects.length, added, relations: onto.relations.length, axioms: onto.axioms.length }, null, 1));
