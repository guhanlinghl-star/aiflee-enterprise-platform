/* 横向滚动提示：宽表 / 沙盘 / 鱼骨在窄屏只能看到一角，这里统一给一个「左右滑动」提示，
   用户一旦真的滑动过就淡出，避免长期干扰。纯展示层，不改变任何容器行为。 */
(function () {
  'use strict';
  if (window.__shHint) return;
  window.__shHint = true;

  var SEL = ['.ta-scroll', '.gf-scroll', '.table-scroll', '.ir-tablewrap', '.table-wrap'].join(',');
  var TEXT = {
    '.gf-scroll': '左右滑动 · 24 个月',
    '.ta-scroll': '左右滑动 · 查看全部队伍',
    '.table-scroll': '左右滑动 · 查看全部列',
    '.ir-tablewrap': '左右滑动 · 查看全部列'
  };

  function labelFor(c) {
    for (var k in TEXT) { if (c.matches(k)) return TEXT[k]; }
    return '左右滑动查看';
  }

  function scan() {
    var nodes = document.querySelectorAll(SEL);
    for (var i = 0; i < nodes.length; i++) {
      var c = nodes[i];
      if (!c.parentElement) continue;
      var pos = getComputedStyle(c.parentElement).position;
      if (pos === 'fixed' || pos === 'sticky') continue;
      var wide = c.scrollWidth > c.clientWidth + 8;
      var host = c.parentElement;
      var chip = host.querySelector(':scope > .sh-chip');
      if (wide && !chip) {
        host.classList.add('sh-wrap');
        var s = document.createElement('span');
        s.className = 'sh-chip';
        s.setAttribute('aria-hidden', 'true');
        s.textContent = labelFor(c);
        host.appendChild(s);
      } else if (!wide && chip) {
        chip.remove();
        host.classList.remove('sh-wrap', 'sh-used');
      }
    }
  }

  var timer = 0;
  function later() { clearTimeout(timer); timer = setTimeout(scan, 150); }

  document.addEventListener('scroll', function (e) {
    var t = e.target;
    if (!t || t.nodeType !== 1 || !t.matches) return;
    if (t.matches(SEL) && t.scrollLeft > 24 && t.parentElement) t.parentElement.classList.add('sh-used');
  }, true);

  window.addEventListener('resize', later);
  document.addEventListener('click', later);
  window.addEventListener('load', later);
  if ('MutationObserver' in window) {
    new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true });
  }
  setTimeout(scan, 400);
})();
