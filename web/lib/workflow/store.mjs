// workflow/store —— 流程实例持久化：JSON 文件 + 原子写，零依赖。
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

const DIR = process.env.AIFLEE_WORKFLOW_DIR || join(homedir(), 'Library', 'Application Support', 'AIFLEE', 'workflow');
const FILE = join(DIR, 'instances.json');

async function ensure() { await mkdir(DIR, { recursive: true }); }

export async function readAll() {
  await ensure();
  try {
    const raw = await readFile(FILE, 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch { return []; }
}

export async function writeAll(items) {
  await ensure();
  const tmp = FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(items, null, 2));
  await rename(tmp, FILE);
}
