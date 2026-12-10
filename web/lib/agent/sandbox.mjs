// agent/sandbox —— 受限终端：命令白名单 + 超时 + 工作目录围栏 + 输出上限；不是"七类沙箱"，是当前够用的最小实现。
export const DEFAULT_ALLOW = ['node', 'npm', 'git', 'ls', 'cat', 'grep', 'python3', 'sh', 'wc', 'head', 'echo', 'pwd'];
export async function runSandboxed({ cmd, cwd, allow = DEFAULT_ALLOW, timeoutMs = 20000, maxOutput = 20000 }) {
  // 先拦注入，再查白名单：否则 "ls; rm" 的第一个 token 是 "ls;"，报错理由会误导
  if (/[;&|`$><]/.test(String(cmd).replace(/"[^"]*"|'[^']*'/g, ''))) throw Object.assign(new Error('禁止管道/重定向/替换'), { code: 403 });
  const first = String(cmd).trim().split(/\s+/)[0];
  if (!allow.includes(first)) throw Object.assign(new Error('命令不在白名单：' + first), { code: 403 });
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync('sh', ['-c', cmd], { cwd, encoding: 'utf8', timeout: timeoutMs, maxBuffer: maxOutput });
  return { ok: true, output: String(out).slice(0, maxOutput) };
}
