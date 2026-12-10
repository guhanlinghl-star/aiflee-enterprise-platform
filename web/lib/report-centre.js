/* 报告中心 · 数据驱动卡片 + 全屏阅读器
 * 数据：web/data/report-catalog.json（50 份，含真实 KPI/预览图/字数）
 *       web/data/reports/<key>.json（正文 sections/blocks）
 * 说明：全部指标来自项目模拟数据；卡片与正文都保留「模拟 / 推算」标注。 */
(function () {
  'use strict';

  var CAT = null, LOADING = null, CURRENT = null;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var fmtNum = function (n) {
    n = Number(n) || 0;
    return n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万' : Math.round(n).toLocaleString('zh-CN');
  };

  /* ---------------- 迷你图（卡片缩略） ---------------- */
  function miniChart(p) {
    if (!p || !p.values || !p.values.length) return '';
    var vals = p.values.slice(0, 12), labels = p.labels || [];
    var max = Math.max.apply(null, vals) || 1, n = vals.length;
    var w = 260, h = 54, gap = n > 8 ? 2 : 4, bw = (w - gap * (n - 1)) / n;
    if (p.type === 'line' || p.type === 'area') {
      var pts = vals.map(function (v, i) {
        return (8 + i * (w - 16) / Math.max(1, n - 1)).toFixed(1) + ',' + (h - 6 - (v / max) * (h - 14)).toFixed(1);
      }).join(' ');
      return '<svg viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true">' +
        '<polyline points="' + pts + '" fill="none" stroke="#2563eb" stroke-width="1.8" stroke-linejoin="round"/></svg>';
    }
    var bars = vals.map(function (v, i) {
      var bh = Math.max(2, (v / max) * (h - 8));
      return '<rect x="' + (i * (bw + gap)).toFixed(1) + '" y="' + (h - bh - 2).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="1.6" fill="' + (i === 0 ? '#bfd4f7' : '#dbe7fb') + '"/>';
    }).join('');
    return '<svg viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true">' + bars + '</svg>';
  }

  /* ---------------- 卡片网格 ---------------- */
  function activeDimKey() {
    var on = $('#objTabs .on');
    if (!on) return 'all';
    var tabs = Array.prototype.slice.call(document.querySelectorAll('#objTabs button'));
    var i = tabs.indexOf(on);
    if (i <= 0) return 'all';
    try { return (typeof DIMS !== 'undefined' && DIMS[i - 1]) ? DIMS[i - 1].key : 'all'; } catch (e) { return 'all'; }
  }

  function buildCard(r, i) {
    var el = document.createElement('button');
    el.type = 'button';
    el.className = 'rep rep-live rv in';
    el.setAttribute('data-key', r.key);
    var kpis = (r.kpis || []).slice(0, 4).map(function (k) {
      return '<div><b>' + esc(k.value) + '</b><span>' + esc(k.label) + '</span></div>';
    }).join('');
    el.innerHTML =
      '<div class="rl-top"><span class="rl-dim">' + esc(r.dimName || r.dim || '综合') + '</span>' +
      '<span class="rl-chars">' + fmtNum(r.chars) + ' 字 · ' + r.chartCount + ' 图 · ' + r.tableCount + ' 表</span></div>' +
      '<h4>' + esc(r.name) + '</h4>' +
      '<p class="rl-brief">' + esc(r.brief || '') + '</p>' +
      '<p class="rl-thesis">' + esc(r.thesis || '') + '</p>' +
      '<div class="dw-preview" aria-hidden="true">' + miniChart(r.preview) +
      '<small>' + esc((r.preview && r.preview.title) || '图型示意 · 数据来自模拟快照') + '</small></div>' +
      '<div class="rl-kpis">' + kpis + '</div>' +
      '<div class="rl-foot"><span>' + esc(r.scope || '') + '</span><em>打开全文 →</em></div>';
    el.addEventListener('click', function () { open(r.key); });
    return el;
  }

  var shown = 0;      // 首屏张数：窄屏 12、宽屏 24，其余折叠，避免 390 宽下铺成 2.8 万像素

  function renderGrid() {
    var g = $('#reportGrid');
    if (!g || !CAT) return;
    var key = activeDimKey();
    var list = CAT.reports.filter(function (r) { return key === 'all' || r.dim === key; });
    if (!list.length) list = CAT.reports.slice(0, PAGE);
    var PAGE = window.innerWidth <= 760 ? 12 : 24;
    shown = Math.min(shown || PAGE, list.length);
    g.innerHTML = '';
    list.forEach(function (r, i) {
      var card = buildCard(r, i);
      if (i >= shown) card.classList.add('is-folded');
      g.appendChild(card);
    });
    var meta = $('#reportMeta');
    if (meta) meta.textContent = list.length + ' 份 · 每份 1 万字以上 · 数据截止 ' + (CAT.refDate || '2026-10-31');
    var more = $('#reportMore');
    if (!more) {
      more = document.createElement('button');
      more.type = 'button'; more.id = 'reportMore'; more.className = 'rp-more';
      g.parentNode.appendChild(more);
      more.addEventListener('click', function () { shown += PAGE; renderGrid(); });
    }
    var rest = list.length - shown;
    more.hidden = rest <= 0;
    more.textContent = '继续展开 ' + Math.min(PAGE, rest) + ' 份（还有 ' + rest + ' 份）';
  }

  /* ---------------- 阅读器：图表 ---------------- */
  var PALETTE = ['#2563eb', '#089eac', '#7c3aed', '#d97706', '#be185d', '#0f766e', '#64748b'];

  function svgWrap(inner, vb) {
    return '<svg class="rc-chart" viewBox="' + vb + '" role="img">' + inner + '</svg>';
  }

  function chartBlock(b) {
    var labels = (b.labels || []).map(String);
    var series = b.series || (b.values ? [{ name: '', values: b.values }] : []);
    if (!series.length || !labels.length) return '';
    var all = series.reduce(function (a, s) { return a.concat(s.values || []); }, []).map(Number);
    var max = Math.max.apply(null, all.concat([1]));
    var type = b.type || 'hbar';
    var head = '<div class="rc-fighead"><b>' + esc(b.title || '') + '</b>' +
      (b.unit ? '<span>单位：' + esc(b.unit) + '</span>' : '') + '</div>';
    var foot = b.note ? '<p class="rc-fignote">' + esc(b.note) + '</p>' : '';
    var svg = '';

    if (type === 'hbar') {
      var rows = labels.map(function (lb, i) {
        var v = Number(series[0].values[i]) || 0;
        return { lb: lb, v: v };
      }).sort(function (a, c) { return c.v - a.v; }).slice(0, 14);
      var W = 640, RH = 26, top = 8, H = top + rows.length * RH + 6, lw = 150;
      var body = rows.map(function (row, i) {
        var bw = (row.v / max) * (W - lw - 70);
        return '<text x="0" y="' + (top + i * RH + 17) + '" font-size="11.5" fill="#5b6472">' + esc(row.lb.slice(0, 14)) + '</text>' +
          '<rect x="' + lw + '" y="' + (top + i * RH + 6) + '" width="' + Math.max(1, bw).toFixed(1) + '" height="14" rx="3" fill="' + PALETTE[0] + '" opacity="' + (0.55 + 0.45 * (1 - i / rows.length)).toFixed(2) + '"/>' +
          '<text x="' + (lw + bw + 6) + '" y="' + (top + i * RH + 17) + '" font-size="11" fill="#111">' + fmtNum(row.v) + '</text>';
      }).join('');
      svg = svgWrap(body, '0 0 ' + W + ' ' + H);
    } else if (type === 'vbar' || type === 'stacked') {
      var n = labels.length, W2 = 640, H2 = 260, padL = 44, padB = 52, plotW = W2 - padL - 12, plotH = H2 - padB - 14;
      var bw2 = plotW / n * 0.62, gap2 = plotW / n;
      var ticks = '';
      for (var t = 0; t <= 4; t++) {
        var y = 14 + plotH - plotH * t / 4;
        ticks += '<line x1="' + padL + '" y1="' + y + '" x2="' + (W2 - 12) + '" y2="' + y + '" stroke="#eef1f5"/>' +
          '<text x="' + (padL - 8) + '" y="' + (y + 4) + '" font-size="10" fill="#8a94a6" text-anchor="end">' + fmtNum(max * t / 4) + '</text>';
      }
      var sbars = labels.map(function (lb, i) {
        var x = padL + i * gap2 + (gap2 - bw2) / 2, acc = 0;
        return series.map(function (s, si) {
          var v = Number(s.values[i]) || 0, hh = (v / max) * plotH;
          var rect = '<rect x="' + x.toFixed(1) + '" y="' + (14 + plotH - acc - hh).toFixed(1) + '" width="' + bw2.toFixed(1) + '" height="' + Math.max(1, hh).toFixed(1) + '" fill="' + PALETTE[si % PALETTE.length] + '"/>';
          acc += hh;
          return rect;
        }).join('') +
          '<text x="' + (x + bw2 / 2).toFixed(1) + '" y="' + (14 + plotH + 14) + '" font-size="9.5" fill="#6b7280" text-anchor="middle" transform="rotate(-28 ' + (x + bw2 / 2).toFixed(1) + ' ' + (14 + plotH + 14) + ')">' + esc(lb.slice(0, 8)) + '</text>';
      }).join('');
      svg = svgWrap(ticks + sbars, '0 0 ' + W2 + ' ' + H2);
    } else if (type === 'line' || type === 'area') {
      var W3 = 640, H3 = 240, pl = 44, pb = 40, pw = W3 - pl - 14, ph = H3 - pb - 14;
      var grid = '';
      for (var k = 0; k <= 4; k++) {
        var yy = 14 + ph - ph * k / 4;
        grid += '<line x1="' + pl + '" y1="' + yy + '" x2="' + (W3 - 14) + '" y2="' + yy + '" stroke="#eef1f5"/>';
      }
      var paths = series.map(function (s, si) {
        var pts = s.values.map(function (v, i) {
          var x = pl + i * pw / Math.max(1, labels.length - 1);
          return x.toFixed(1) + ',' + (14 + ph - (Number(v) || 0) / max * ph).toFixed(1);
        });
        var d = 'M' + pts.join(' L');
        var area = type === 'area' ? '<path d="' + d + ' L' + (pl + pw) + ',' + (14 + ph) + ' L' + pl + ',' + (14 + ph) + ' Z" fill="' + PALETTE[si % PALETTE.length] + '" opacity=".12"/>' : '';
        return area + '<path d="' + d + '" fill="none" stroke="' + PALETTE[si % PALETTE.length] + '" stroke-width="2"/>';
      }).join('');
      var xl = labels.map(function (lb, i) {
        return '<text x="' + (pl + i * pw / Math.max(1, labels.length - 1)).toFixed(1) + '" y="' + (14 + ph + 16) + '" font-size="9.5" fill="#8a94a6" text-anchor="middle">' + esc(lb) + '</text>';
      }).join('');
      svg = svgWrap(grid + paths + xl, '0 0 ' + W3 + ' ' + H3);
    } else if (type === 'donut') {
      var total = (series[0].values || []).reduce(function (a, v) { return a + (Number(v) || 0); }, 0) || 1;
      var cx = 110, cy = 110, R = 82, r0 = 50, acc2 = -Math.PI / 2, segs = '';
      labels.forEach(function (lb, i) {
        var v = Number(series[0].values[i]) || 0, ang = v / total * Math.PI * 2;
        var a0 = acc2, a1 = acc2 + ang; acc2 = a1;
        var large = ang > Math.PI ? 1 : 0;
        var p = function (rad, a) { return (cx + rad * Math.cos(a)).toFixed(2) + ',' + (cy + rad * Math.sin(a)).toFixed(2); };
        segs += '<path d="M' + p(R, a0) + ' A' + R + ',' + R + ' 0 ' + large + ' 1 ' + p(R, a1) + ' L' + p(r0, a1) + ' A' + r0 + ',' + r0 + ' 0 ' + large + ' 0 ' + p(r0, a0) + ' Z" fill="' + PALETTE[i % PALETTE.length] + '"/>';
      });
      var legend = labels.slice(0, 8).map(function (lb, i) {
        return '<g><rect x="238" y="' + (34 + i * 22) + '" width="9" height="9" rx="2" fill="' + PALETTE[i % PALETTE.length] + '"/>' +
          '<text x="253" y="' + (42 + i * 22) + '" font-size="11" fill="#374151">' + esc(lb.slice(0, 12)) + ' · ' + fmtNum(series[0].values[i]) + '</text></g>';
      }).join('');
      svg = svgWrap(segs + legend, '0 0 460 220');
    } else if (type === 'radar') {
      var cx2 = 170, cy2 = 150, Rr = 104, nn = labels.length, poly = '', rings = '';
      var pt = function (i, rad) { var a = -Math.PI / 2 + i * 2 * Math.PI / nn; return (cx2 + rad * Math.cos(a)).toFixed(1) + ',' + (cy2 + rad * Math.sin(a)).toFixed(1); };
      [0.25, 0.5, 0.75, 1].forEach(function (f) {
        rings += '<polygon points="' + labels.map(function (_, i) { return pt(i, Rr * f); }).join(' ') + '" fill="none" stroke="#e8ecf2"/>';
      });
      series.forEach(function (s, si) {
        poly += '<polygon points="' + s.values.map(function (v, i) { return pt(i, Rr * (Number(v) || 0) / max); }).join(' ') + '" fill="' + PALETTE[si % PALETTE.length] + '" fill-opacity=".14" stroke="' + PALETTE[si % PALETTE.length] + '" stroke-width="2"/>';
      });
      var labs = labels.map(function (lb, i) {
        var a = -Math.PI / 2 + i * 2 * Math.PI / nn;
        return '<text x="' + (cx2 + (Rr + 20) * Math.cos(a)).toFixed(1) + '" y="' + (cy2 + (Rr + 20) * Math.sin(a) + 4).toFixed(1) + '" font-size="10" fill="#6b7280" text-anchor="middle">' + esc(lb.slice(0, 6)) + '</text>';
      }).join('');
      svg = svgWrap(rings + poly + labs, '0 0 340 300');
    } else if (type === 'heatmap') {
      var cols = labels.length, rowsN = series.length;
      var cw = Math.min(64, 620 / Math.max(1, cols)), ch = 26;
      var cells = '';
      series.forEach(function (s, ri) {
        (s.values || []).forEach(function (v, ci) {
          var op = max ? Math.max(0.08, Number(v) / max) : 0.1;
          cells += '<rect x="' + (ci * cw) + '" y="' + (ri * ch + 4) + '" width="' + (cw - 3) + '" height="' + (ch - 4) + '" rx="3" fill="#2563eb" opacity="' + op.toFixed(2) + '"/>' +
            '<text x="' + (ci * cw + (cw - 3) / 2) + '" y="' + (ri * ch + 20) + '" font-size="9.5" fill="' + (op > 0.55 ? '#fff' : '#374151') + '" text-anchor="middle">' + fmtNum(v) + '</text>';
        });
      });
      svg = svgWrap(cells, '0 0 ' + Math.max(200, cols * cw) + ' ' + (rowsN * ch + 10));
    } else {
      svg = svgWrap('<text x="10" y="24" font-size="12" fill="#8a94a6">该图型暂以表格呈现</text>', '0 0 320 40');
    }

    var legend2 = series.length > 1 ? '<div class="rc-legend">' + series.map(function (s, i) {
      return '<span><i style="background:' + PALETTE[i % PALETTE.length] + '"></i>' + esc(s.name || ('系列' + (i + 1))) + '</span>';
    }).join('') + '</div>' : '';
    return '<figure class="rc-fig">' + head + legend2 + svg + foot + '</figure>';
  }

  /* ---------------- 阅读器：正文块 ---------------- */
  function inline(s) {
    return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
  }

  function blockHTML(b) {
    if (!b) return '';
    if (b.kind === 'p') return '<p class="rc-p">' + inline(b.text || '') + '</p>';
    if (b.kind === 'list') return '<ul class="rc-list">' + (b.items || []).map(function (it) { return '<li>' + inline(it) + '</li>'; }).join('') + '</ul>';
    if (b.kind === 'callout') return '<div class="rc-callout"><b>' + esc(b.title || '提示') + '</b><p>' + inline(b.text || '') + '</p></div>';
    if (b.kind === 'chart') return chartBlock(b);
    if (b.kind === 'table') {
      var cols = b.columns || [], rows = b.rows || [];
      var head = cols.map(function (c) { return '<th' + (c.align ? ' style="text-align:' + c.align + '"' : '') + '>' + esc(c.label || c.key) + '</th>'; }).join('');
      var body = rows.map(function (r) {
        return '<tr>' + cols.map(function (c) {
          var v = Array.isArray(r) ? r[cols.indexOf(c)] : r[c.key];
          var txt = c.fmt === 'pct' ? (Number(v) + '%') : c.fmt === 'money' ? ('¥' + fmtNum(v)) : c.fmt === 'num' ? fmtNum(v) : (v == null ? '—' : String(v));
          return '<td' + (c.align ? ' style="text-align:' + c.align + '"' : '') + '>' + esc(txt) + '</td>';
        }).join('') + '</tr>';
      }).join('');
      return '<div class="rc-tablewrap">' + (b.caption ? '<p class="rc-cap">' + esc(b.caption) + '</p>' : '') +
        '<table class="rc-table"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>' +
        (b.note ? '<p class="rc-note">' + esc(b.note) + '</p>' : '') + '</div>';
    }
    return '';
  }

  function renderReport(j) {
    var sections = j.sections || [];
    var toc = sections.map(function (s) {
      return '<a href="#rc-sec-' + s.no + '"><span>' + String(s.no).padStart(2, '0') + '</span>' + esc(s.heading || s.kicker || '') + '</a>';
    }).join('');
    var body = sections.map(function (s) {
      return '<section class="rc-sec" id="rc-sec-' + s.no + '">' +
        '<header class="rc-sechead"><span class="rc-kicker">' + esc(s.kicker || '') + '</span>' +
        '<h3>' + esc(s.heading || '') + '</h3></header>' +
        (s.blocks || []).map(blockHTML).join('') + '</section>';
    }).join('');
    var kp = (j.kpis || []).map(function (k) {
      return '<div><b>' + esc(k.value) + '</b><span>' + esc(k.label) + '</span><em>' + esc(k.note || '') + '</em></div>';
    }).join('');
    return '<div class="rc">' +
      '<div class="rc-top"><div class="rc-meta"><span>' + esc(j.dimName || '') + '</span><span>' + esc(j.scope || '') + '</span><span>数据截止 ' + esc(j.refDate || '') + '</span></div>' +
      '<div class="rc-acts"><button type="button" class="rc-btn" id="rcPrint">打印 / 存 PDF</button><button type="button" class="rc-btn" id="rcMd">导出 Markdown</button></div></div>' +
      '<h1 class="rc-title">' + esc(j.name) + '</h1>' +
      '<p class="rc-thesis">' + inline(j.thesis || '') + '</p>' +
      '<div class="rc-kpis">' + kp + '</div>' +
      '<p class="rc-stamp">模拟数据 · ' + esc(j.sample || '某互联网科技') + ' · 全文 ' + fmtNum(j.chars) + ' 字 / ' + j.sectionCount + ' 节 / ' + j.chartCount + ' 图 / ' + j.tableCount + ' 表 · 阅读约 ' + j.minutes + ' 分钟</p>' +
      '<div class="rc-layout"><nav class="rc-toc"><b>目录</b>' + toc + '</nav><article class="rc-body">' + body +
      '<section class="rc-sec rc-sources"><h3>数据来源与边界</h3><ul class="rc-list">' +
      (j.sources || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
      '<li>代码行、AI tokens、AI 调用为项目模拟推算值，不是代码仓库或 AI 网关日志；不得用于个人绩效排名或能力评价。</li>' +
      '<li>本报告不推断人格、潜力上限与淘汰风险；所有比率均标注分母与口径。</li></ul></section>' +
      '</article></div></div>';
  }

  /* ---------------- 打开报告 ---------------- */
  function openSheetWith(html, wide) {
    var sheet = $('#sheet'), body = $('#sheetBody');
    if (!sheet || !body) return;
    body.innerHTML = html;
    var panel = sheet.querySelector('.panel');
    if (panel) panel.classList.add('wide');
    sheet.classList.add('on');
    sheet.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    body.scrollTop = 0;
  }

  function open(key) {
    var reader = window.InsightReport || window.AifleeInsightReport;
    if (reader && typeof reader.open === 'function') {
      try { return reader.open(key); } catch (e) { /* fall through */ }
    }
    load().then(function () {
      var meta = CAT.reports.filter(function (r) { return r.key === key; })[0];
      openSheetWith('<div class="rc-loading">正在生成「' + esc(meta ? meta.name : key) + '」的全文…</div>', true);
      fetch('data/reports/' + key + '.json', { cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (j) {
          CURRENT = j;
          openSheetWith(renderReport(j), true);
          wireActions(j);
        })
        .catch(function (e) {
          openSheetWith('<div class="rc-loading">报告读取失败：' + esc(String(e && e.message || e)) + '</div>', true);
        });
    });
  }

  function plainText(j) {
    var out = ['# ' + j.name, '', j.thesis || '', ''];
    (j.sections || []).forEach(function (s) {
      out.push('## ' + (s.kicker ? s.kicker + ' · ' : '') + (s.heading || ''));
      (s.blocks || []).forEach(function (b) {
        if (b.kind === 'p') out.push(b.text || '');
        else if (b.kind === 'list') (b.items || []).forEach(function (i) { out.push('- ' + i); });
        else if (b.kind === 'callout') out.push('> ' + (b.text || ''));
        else if (b.kind === 'table') {
          out.push('| ' + (b.columns || []).map(function (c) { return c.label || c.key; }).join(' | ') + ' |');
          out.push('|' + (b.columns || []).map(function () { return '---'; }).join('|') + '|');
          (b.rows || []).forEach(function (r) {
            out.push('| ' + (b.columns || []).map(function (c) { var v = Array.isArray(r) ? r[b.columns.indexOf(c)] : r[c.key]; return v == null ? '' : v; }).join(' | ') + ' |');
          });
        } else if (b.kind === 'chart') out.push('【图】' + (b.title || b.type || '') + '：' + (b.note || ''));
      });
      out.push('');
    });
    return out.join('\n');
  }

  function wireActions(j) {
    var md = $('#rcMd');
    if (md) md.onclick = function () {
      var blob = new Blob([plainText(j)], { type: 'text/markdown;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = j.key + '-' + (j.name || 'report') + '.md';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    };
    var pr = $('#rcPrint');
    if (pr) pr.onclick = function () { window.print(); };
    document.querySelectorAll('.rc-toc a').forEach(function (a) {
      a.onclick = function (ev) {
        ev.preventDefault();
        var t = document.getElementById(a.getAttribute('href').slice(1));
        if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });
  }

  /* ---------------- 加载 ---------------- */
  function load() {
    if (CAT) return Promise.resolve(CAT);
    if (LOADING) return LOADING;
    LOADING = fetch('data/report-catalog.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('catalog ' + r.status); return r.json(); })
      .then(function (j) { CAT = j; return j; })
      .catch(function () { CAT = { reports: [], refDate: '' }; return CAT; });
    return LOADING;
  }

  function boot() {
    load().then(function () {
      var orig = window.renderReports;
      window.renderReports = function () {
        if (CAT && CAT.reports && CAT.reports.length) { renderGrid(); return; }
        if (typeof orig === 'function') return orig.apply(window, arguments);
      };
      if (typeof orig === 'function') renderGrid();
      var tabs = document.getElementById('objTabs');
      if (tabs) tabs.addEventListener('click', function () { setTimeout(renderGrid, 0); });
    });
  }

  window.AifleeReportCentre = { open: open, render: renderGrid, load: load };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
