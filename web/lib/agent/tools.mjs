// agent/tools —— 工具注册表：JSON Schema 校验、权限、配额、dry-run、审计钩子。
const TYPES = { string: 'string', number: 'number', boolean: 'boolean', object: 'object', array: 'array' };

export function createRegistry({ audit = () => {} } = {}) {
  const tools = new Map();
  const limits = new Map();
  const usage = new Map();
  const reg = {
    register(def) {
      if (!def?.name || typeof def.handler !== 'function') throw Object.assign(new Error('工具必须有 name 与 handler'), { code: 422 });
      tools.set(def.name, { schema: def.schema || { type: 'object', properties: {}, required: [] }, permission: def.permission || null, dryRun: !!def.dryRun, handler: def.handler, description: def.description || '' });
      return reg;
    },
    list() { return [...tools.values()].map(({ handler, ...t }) => t); },
    setLimit(name, n) { limits.set(name, n); },
    validate(name, args) {
      const t = tools.get(name);
      if (!t) return { ok: false, error: 'unknown_tool' };
      const s = t.schema;
      for (const k of s.required || []) if (!(k in (args || {}))) return { ok: false, error: `missing:${k}` };
      for (const [k, v] of Object.entries(args || {})) {
        const p = s.properties?.[k];
        if (p && TYPES[p.type] && typeof v !== TYPES[p.type]) return { ok: false, error: `type:${k}` };
      }
      return { ok: true };
    },
    async call(name, args = {}, ctx = {}) {
      const t = tools.get(name);
      const v = reg.validate(name, args);
      if (!v.ok) { audit({ name, args, ok: false, error: v.error }); return { ok: false, error: v.error }; }
      if (t.permission && ctx.role && !(ctx.permissions || []).includes(t.permission)) {
        audit({ name, args, ok: false, error: 'denied' });
        return { ok: false, error: 'denied' };
      }
      const used = usage.get(name) || 0;
      const cap = limits.get(name);
      if (cap != null && used >= cap) { audit({ name, args, ok: false, error: 'quota' }); return { ok: false, error: 'quota_exceeded' }; }
      usage.set(name, used + 1);
      if (t.dryRun || ctx.dryRun) { audit({ name, args, ok: true, dryRun: true }); return { ok: true, dryRun: true, result: null }; }
      try {
        const result = await t.handler(args, ctx);
        audit({ name, args, ok: true });
        return { ok: true, result };
      } catch (e) {
        audit({ name, args, ok: false, error: String(e.message || e) });
        return { ok: false, error: String(e.message || e) };
      }
    },
    usage: () => Object.fromEntries(usage),
  };
  return reg;
}
