(function () {
  'use strict';
  if (document.querySelector('.arp-top')) return;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const nav = document.createElement('nav');
  nav.className = 'arp-top'; nav.setAttribute('aria-label', '报告与章节导航');
  const line = document.createElement('div'); line.className = 'arp-main';
  const brand = document.createElement('a'); brand.className = 'arp-brand'; brand.href = 'app.html#reports'; brand.innerHTML = "<span>AI人力资源工作台</span>"; line.appendChild(brand);
  const title = document.createElement('span'); title.className = 'arp-title'; title.textContent = document.title; line.appendChild(title);
  const pages = document.createElement('div'); pages.className = 'arp-pages';
  [['app.html#reports', '全部报告'], ['insight-report.html', '专题洞察'], ['talent-report.html', '人才盘点']].forEach(([href, label]) => {
    const a = document.createElement('a'); a.href = href; a.textContent = label;
    if (location.pathname.endsWith(href.split('#')[0])) a.setAttribute('aria-current', 'page');
    a.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0 || reduced()) return;
      event.preventDefault(); document.body.classList.add('arp-leave'); setTimeout(() => { location.href = href; }, 160);
    }); pages.appendChild(a);
  });
  ['exportBtn', 'printBtn'].forEach(id => { const el = document.getElementById(id); if (el) pages.appendChild(el); });
  line.appendChild(pages); nav.appendChild(line);
  const chapters = document.createElement('div'); chapters.className = 'arp-chapters';
  const details = Array.from(document.querySelectorAll('.sidebar .nav details'));
  const links = details.length ? details.map(d => d.querySelector('a[href^="#"]')).filter(Boolean) : Array.from(document.querySelectorAll('.side a[href^="#"], aside nav a[href^="#"]'));
  const targets = [];
  links.forEach((source, index) => {
    const target = document.getElementById(source.getAttribute('href').slice(1)); if (!target) return;
    const a = document.createElement('a'); a.href = source.getAttribute('href');
    const summary = details[index] && details[index].querySelector('summary');
    a.textContent = summary ? summary.textContent.replace(/[›\d]/g, '').trim() : source.textContent.trim();
    a.addEventListener('click', event => {
      event.preventDefault(); history.replaceState(null, '', a.getAttribute('href'));
      target.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
      chapters.querySelectorAll('a').forEach(link => link.removeAttribute('aria-current')); a.setAttribute('aria-current', 'location');
      target.classList.remove('arp-arrive'); void target.offsetWidth; target.classList.add('arp-arrive');
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1'); target.focus({ preventScroll: true });
    }); chapters.appendChild(a); targets.push({ target, a });
  });
  nav.appendChild(chapters); document.body.prepend(nav); document.body.classList.add('arp-enhanced');
  if (targets[0]) targets[0].a.setAttribute('aria-current', 'location');
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      const entry = entries.filter(e => e.isIntersecting).sort((a,b) => b.intersectionRatio-a.intersectionRatio)[0]; if (!entry) return;
      targets.forEach(({target,a}) => { if (target === entry.target) a.setAttribute('aria-current','location'); else a.removeAttribute('aria-current'); });
    }, { rootMargin: '-155px 0px -45% 0px', threshold: [0,.2,.5] }); targets.forEach(x => observer.observe(x.target));
  }
  window.addEventListener('pageshow', () => document.body.classList.remove('arp-leave'));
})();
