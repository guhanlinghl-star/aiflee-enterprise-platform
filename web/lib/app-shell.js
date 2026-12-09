/* aiflee app shell — navigation-driven module deck.
   Keeps one module on screen at a time, syncs the URL hash, and lazily
   boots the 3D sandbox the first time its module is opened. */
(() => {
  'use strict';

  const MODULES = [
    { id:'ask', label:'提问工作台', short:'提问', icon:'spark' },
    { id:'data-assets', label:'数据资产', short:'资产', icon:'db' },
    { id:'tags', label:'技术标签', short:'标签', icon:'tag' },
    { id:'people', label:'人才画像', short:'画像', icon:'user' },
    { id:'talent', label:'人才搜推', short:'搜推', icon:'search' },
    { id:'ai-team', label:'AI 人才组队', short:'组队', icon:'team' },
    { id:'sandbox', label:'组织沙盘', short:'沙盘', icon:'cube' },
    { id:'reports', label:'报告中心', short:'报告', icon:'doc' },
    { id:'panorama', label:'报告全景', short:'全景', icon:'map' },
    { id:'cockpit', label:'人力资源驾驶舱', short:'驾驶舱', icon:'gauge' }
  ];

  const ICONS = {
    gauge:'<path d="M4 19a10 10 0 1 1 16 0H4Z"/><path d="m12 13 5-5M6 11l1.5 1M12 5v2M18 11l-1.5 1"/><circle cx="12" cy="13" r="1.6"/>',
    spark:'<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.8 2.8M14.9 14.9l2.8 2.8M6.3 17.7l2.8-2.8M14.9 9.1l2.8-2.8"/>',
    db:'<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>',
    tag:'<path d="M3 12V5a2 2 0 0 1 2-2h7l9 9-9 9-9-9Z"/><circle cx="7.5" cy="7.5" r="1.4"/>',
    user:'<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c.7-3.6 3.8-5.6 7.5-5.6s6.8 2 7.5 5.6"/>',
    search:'<circle cx="11" cy="11" r="6.4"/><path d="m16 16 5 5"/><path d="M8.4 11h5.2M11 8.4v5.2"/>',
    team:'<circle cx="9" cy="8" r="3"/><path d="M3.4 19c.6-3.1 3-4.8 5.6-4.8s5 1.7 5.6 4.8"/><path d="M15.8 5.4a2.8 2.8 0 0 1 0 5.2M17.6 14.8c1.8.6 3 2 3.4 4.2"/>',
    cube:'<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>',
    doc:'<path d="M6 3h8l4 4v14H6V3Z"/><path d="M14 3v4h4M9 11h6M9 15h6M9 19h3"/>',
    map:'<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z"/><path d="M9 3v15M15 6v15"/>'
  };

  const root = document.documentElement;
  const panels = new Map();
  document.querySelectorAll('.module[data-module]').forEach(p => panels.set(p.dataset.module, p));
  if (!panels.size) return;

  const navLinks = [...document.querySelectorAll('.nav-links a[data-mod]')];
  const ink = document.querySelector('.nav-ink');
  const tabLinks = [];
  let current = null;
  let sandboxReady = false;
  const hashId = () => location.hash.replace(/^#/, '');

  /* ---------------------------------------------------------------- tab bar */
  const tabbar = document.createElement('nav');
  tabbar.className = 'tabbar';
  tabbar.setAttribute('aria-label', '模块切换');
  tabbar.innerHTML = MODULES.map(m =>
    `<a href="#${m.id}" data-mod="${m.id}"><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[m.icon]}</svg></span><span>${m.short}</span></a>`
  ).join('');
  document.body.appendChild(tabbar);
  tabLinks.push(...tabbar.querySelectorAll('a[data-mod]'));

  /* -------------------------------------------------------------- nav paint */
  function moveInk() {
    if (!ink) return;
    const active = navLinks.find(a => a.dataset.mod === current) ||
                   document.querySelector('.nav-links a[aria-current="page"]');
    if (!active) { ink.style.width = '0px'; return; }
    ink.style.width = active.offsetWidth + 'px';
    ink.style.transform = `translateX(${active.offsetLeft}px)`;
  }

  function paint(id) {
    root.dataset.module = id;
    document.body.dataset.theme = id === 'ask' ? 'dark' : 'light';
    const meta = MODULES.find(m => m.id === id);
    navLinks.concat(tabLinks).forEach(a => {
      if (a.dataset.mod === id) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    if (meta) document.title = `${meta.label} · aiflee.top`;
    moveInk();
  }

  /* ------------------------------------------------------------- hash + nav */
  function writeHash(id, mode) {
    if (mode === 'history') return;
    const next = '#' + id;
    if (location.hash === next) return;
    try {
      history[mode === 'init' ? 'replaceState' : 'pushState']({ module: id }, '', next);
    } catch (_) {
      location.hash = id;
    }
  }

  function show(id, opts = {}) {
    const next = panels.get(id) || panels.get('ask');
    const target = next.dataset.module;
    if (current === target) {
      if (opts.top) next.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    panels.forEach((panel, key) => {
      const on = key === target;
      panel.classList.toggle('on', on);
      panel.setAttribute('aria-hidden', on ? 'false' : 'true');
      if ('inert' in panel) panel.inert = !on;
      if (on) panel.scrollTop = opts.keepScroll ? panel.scrollTop : 0;
    });

    current = target;
    paint(target);
    writeHash(target, opts.source || 'nav');
    window.dispatchEvent(new CustomEvent('aiflee:module', { detail: { id: target } }));
    root.style.setProperty('--p', '0');

    requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
      moveInk();
      if (target === 'sandbox') {
        ensureSandbox();
        setTimeout(() => {
          window.dispatchEvent(new Event('resize'));
          const sb = window.talentSandbox;
          if (sb && typeof sb.render === 'function') sb.render();
        }, 80);
      }
    });
  }

  function ensureSandbox() {
    if (sandboxReady) return;
    if (typeof window.initTalentSandbox !== 'function') return;
    sandboxReady = true;
    try { window.initTalentSandbox(); }
    catch (err) { console.error('[aiflee] sandbox init failed', err); }
  }

  /* scroll progress line */
  panels.forEach(panel => {
    panel.addEventListener('scroll', () => {
      if (panel !== panels.get(current)) return;
      const max = panel.scrollHeight - panel.clientHeight;
      const p = max > 8 ? panel.scrollTop / max : 0;
      root.style.setProperty('--p', Math.min(1, Math.max(0, p)).toFixed(4));
    }, { passive: true });
  });

  /* ---------------------------------------------------------------- events */
  document.addEventListener('click', e => {
    const link = e.target.closest('a[href^="#"]');
    if (!link) return;
    const id = link.getAttribute('href').slice(1);
    if (!id || !panels.has(id)) return;
    e.preventDefault();
    const before = current;
    show(id, { top: true });
    if (before === id) {
      panels.get(id).scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (link.dataset.focus) {
      requestAnimationFrame(() => {
        const el = document.getElementById(link.dataset.focus);
        if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
    }
  });

  /* a skill tag in the tag module opens the people module with that filter */
  document.addEventListener('click', e => {
    if (!e.target.closest('#dirGrid [data-skill]')) return;
    setTimeout(() => {
      if (current !== 'people') show('people', { top: true });
    }, 0);
  });

  window.addEventListener('popstate', () => {
    const id = hashId();
    show(panels.has(id) ? id : 'ask', { source: 'history' });
  });

  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const sheet = document.getElementById('sheet');
    if (sheet && sheet.classList.contains('on')) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    const i = MODULES.findIndex(m => m.id === current);
    const step = e.key === 'ArrowRight' ? 1 : -1;
    const next = MODULES[(i + step + MODULES.length) % MODULES.length];
    e.preventDefault();
    show(next.id);
  });

  window.addEventListener('resize', () => { moveInk(); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(moveInk);

  /* pointer glow on the ask stage (desktop only) */
  if (window.matchMedia('(pointer:fine)').matches) {
    const ask = panels.get('ask');
    ask.addEventListener('pointermove', e => {
      ask.style.setProperty('--mx', e.clientX + 'px');
      ask.style.setProperty('--my', e.clientY + 'px');
    }, { passive: true });
  }

  /* ---------------------------------------------------------------- boot */
  function boot() {
    const initial = panels.has(hashId()) ? hashId() : 'ask';
    show(initial, { source: 'init' });
    setTimeout(moveInk, 60);
    setTimeout(moveInk, 400);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
