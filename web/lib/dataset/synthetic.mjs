// dataset/synthetic —— 按契约生成确定性合成数据；仅测试/沙盘，不是真实数据。
const pad = (n) => String(n).padStart(5, '0');
const day = (i) => new Date(Date.UTC(2026, 0, 1 + (i % 300))).toISOString().slice(0, 10);
const pick = (arr, i) => arr[i % arr.length];
export function generateRows(contract, n = 10) {
  return Array.from({ length: n }, (_, i) => Object.fromEntries((contract.fields || []).map((f) => {
    let v;
    const en = (contract.quality || []).find((q) => q.rule === 'enum' && (q.fields || []).includes(f.name));
    if (en) v = pick(en.values, i);
    else if (f.name === 'status') v = 'active';
    else if (f.name === 'priority') v = pick(['P0', 'P1', 'P2', 'P3'], i);
    else if (f.name === 'workflow_key') v = 'hr.leave.approval';
    else if (f.name === 'current_node') v = 'manager';
    else if (f.name === 'assignee') v = 'E002';
    else if (f.type === 'number' || f.type === 'integer') v = 100 + i * 37;
    else if (f.type === 'date' || f.type === 'datetime') v = day(i);
    else if (f.type === 'boolean') v = i % 2 === 0;
    else if (f.pii === 'name') v = '员工' + pad(i + 1);
    else v = (contract.objectType || 'X') + '-' + pad(i + 1);
    return [f.name, v];
  })));
}
