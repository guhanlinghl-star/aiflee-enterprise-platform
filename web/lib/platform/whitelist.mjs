// platform/whitelist —— 生产模块白名单：未验收模块不得出现在导航，也不得直调 API。
export function allowedModules(env = process.env) {
  const raw = env.AIFLEE_PILOT_MODULES;
  return raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : null;
}
export function isModuleAllowed(id, allowed = allowedModules()) {
  return allowed === null ? true : allowed.includes(id);
}
