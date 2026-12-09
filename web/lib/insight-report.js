/*!
 * InsightReport — 报告阅读器（零依赖 / IIFE / ES2019）
 * 把 web/data/reports/<key>.json 渲染成全屏阅读页，或挂载到指定容器。
 *
 *   InsightReport.open(reportOrKey)  -> Promise<report|null>
 *   InsightReport.mount(el, report)  -> HTMLElement
 *   InsightReport.close()
 */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 0. 常量与小工具
   * ------------------------------------------------------------------ */

  var SCRIPT_SRC = '';
  try {
    if (document.currentScript && document.currentScript.src) SCRIPT_SRC = document.currentScript.src;
  } catch (e0) { /* ignore */ }
  if (!SCRIPT_SRC) {
    try {
      var allScripts = document.getElementsByTagName('script');
      for (var si = 0; si < allScripts.length; si++) {
        if (/insight-report\.js(\?|#|$)/.test(allScripts[si].src || '')) { SCRIPT_SRC = allScripts[si].src; break; }
      }
    } catch (e1) { /* ignore */ }
  }

  var OBJ_LABEL = {
    person: '人才洞察', job: '岗位洞察', project: '项目洞察', org: '组织洞察',
    biz: '业务洞察', product: '产品洞察', strategy: '战略洞察'
  };

  var CHART_LABEL = {
    hbar: '水平条形图', bar: '柱状图', line: '折线图', area: '面积图',
    histogram: '直方图', donut: '环形图', scatter: '散点图', heatmap: '热力图',
    radar: '雷达图', waterfall: '瀑布图'
  };

  var PALETTE = ['#2563eb', '#0ea5a4', '#f59e0b', '#e5484d', '#7c3aed', '#16a34a', '#0891b2', '#c2410c'];

  var MONO = '"SF Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
  var SANS = '-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';

  var overlayRoot = null;
  var overlayReport = null;
  var overlayKey = '';
  var openSeq = 0;
  var uidSeq = 0;
  var bodyLock = null;
  var lastFocus = null;

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function isFiniteNum(v) { return typeof v === 'number' && isFinite(v); }

  function fmtInt(v) {
    if (!isFiniteNum(v)) return '—';
    try { return Math.round(v).toLocaleString('en-US'); } catch (e) { return String(Math.round(v)); }
  }

  function trimZeros(s) {
    return String(s).replace(/\.0+$/, '').replace(/(\.\d)0+$/, '$1');
  }

  function trimPct(v) {
    var n = Math.round(v * 10) / 10;
    return trimZeros(n.toFixed(1)) + '%';
  }

  function fmtMoney(v) {
    if (!isFiniteNum(v)) return '—';
    var sign = v < 0 ? '-' : '';
    var a = Math.abs(v);
    if (a >= 1e8) return sign + '¥' + trimZeros((a / 1e8).toFixed(2)) + ' 亿';
    return sign + '¥' + fmtInt(a);
  }

  function fmtMoneyShort(v) {
    if (!isFiniteNum(v)) return '—';
    var sign = v < 0 ? '-' : '';
    var a = Math.abs(v);
    if (a >= 1e8) return sign + trimZeros((a / 1e8).toFixed(2)) + ' 亿';
    if (a >= 1e4) return sign + trimZeros((a / 1e4).toFixed(1)) + ' 万';
    return sign + fmtInt(a);
  }

  function fmtCell(v, fmt) {
    if (v === null || v === undefined) return '—';
    if (typeof v === 'string' && v.trim() === '') return '—';
    if (fmt === 'pct') {
      if (typeof v === 'number') return trimPct(v);
      return /%/.test(String(v)) ? String(v) : String(v) + '%';
    }
    if (fmt === 'num') return typeof v === 'number' ? fmtInt(v) : String(v);
    if (fmt === 'num1') {
      if (typeof v !== 'number') return String(v);
      var s = Math.abs(v).toFixed(1);
      var parts = s.split('.');
      return (v < 0 ? '-' : '') + fmtInt(Number(parts[0])) + '.' + parts[1];
    }
    if (fmt === 'money') return fmtMoney(v);
    if (fmt === 'moneyShort') return fmtMoneyShort(v);
    return String(v);
  }

  function isNumFmt(fmt) {
    return fmt === 'num' || fmt === 'num1' || fmt === 'pct' || fmt === 'money' || fmt === 'moneyShort';
  }

  function inline(text) {
    var s = esc(String(text == null ? '' : text));
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\n/g, '<br>');
    return s;
  }

  function pad2(n) {
    n = parseInt(n, 10) || 0;
    return n < 10 ? '0' + n : String(n);
  }

  function typeLabel(type) {
    return CHART_LABEL[type] || type;
  }

  function reportType(report) {
    return OBJ_LABEL[report && report.obj] || '数据洞察';
  }

  function nextUid() {
    uidSeq += 1;
    return 'ir' + uidSeq + '-' + String(Math.random()).slice(2, 7);
  }

  function dataUrl(key) {
    key = String(key || '').replace(/\.json$/i, '');
    var rel = '../data/reports/' + encodeURIComponent(key) + '.json';
    try {
      if (SCRIPT_SRC) return new URL(rel, SCRIPT_SRC).href;
    } catch (e) { /* ignore */ }
    return 'data/reports/' + encodeURIComponent(key) + '.json';
  }

  /* ------------------------------------------------------------------ *
   * 1. 内联 SVG 图表引擎
   * ------------------------------------------------------------------ */

  function svgEl(name, attrs, inner) {
    var s = '<' + name;
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        var v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        s += ' ' + k + '="' + esc(v) + '"';
      }
    }
    return inner === undefined || inner === null ? s + '/>' : s + '>' + inner + '</' + name + '>';
  }

  function svgText(x, y, str, attrs) {
    var a = attrs || {};
    a.x = Math.round(x * 10) / 10;
    a.y = Math.round(y * 10) / 10;
    return svgEl('text', a, esc(str));
  }

  function textWidth(str, fs) {
    var s = String(str == null ? '' : str);
    var w = 0;
    for (var i = 0; i < s.length; i++) {
      w += s.charCodeAt(i) > 255 ? fs : fs * 0.56;
    }
    return w;
  }

  function shorten(str, maxPx, fs) {
    var s = String(str == null ? '' : str);
    if (textWidth(s, fs) <= maxPx) return s;
    var out = '';
    for (var i = 0; i < s.length; i++) {
      out += s.charAt(i);
      if (textWidth(out + '…', fs) > maxPx) { out = out.slice(0, -1); break; }
    }
    return out + '…';
  }

  function fmtAxis(v) {
    if (!isFiniteNum(v)) return '';
    var av = Math.abs(v);
    if (av >= 1e8) return trimZeros((v / 1e8).toFixed(1)) + '亿';
    if (av >= 1e4) return trimZeros((v / 1e4).toFixed(1)) + '万';
    if (av >= 1000) return fmtInt(v);
    if (av >= 100) return trimZeros(v.toFixed(0));
    return trimZeros(v.toFixed(1));
  }

  function axisUnitOf(lo, hi) {
    var m = Math.max(Math.abs(Number(lo) || 0), Math.abs(Number(hi) || 0));
    if (m >= 1e8) return { d: 1e8, s: '亿' };
    if (m >= 1e4) return { d: 1e4, s: '万' };
    return null;
  }

  function fmtAxisU(v, u) {
    if (!u) return fmtAxis(v);
    var x = v / u.d;
    var abs = Math.abs(x);
    var dec = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
    return trimZeros(x.toFixed(dec)) + u.s;
  }

  var SHORT_UNIT = { '人': 1, 'h': 1, '小时': 1, '%': 1, '个': 1, '项': 1, '天': 1, '年': 1, '月': 1, '分': 1, '元': 1, '万元': 1, '亿元': 1 };

  function fmtVal(v, unit) {
    var s = fmtAxis(v);
    if (!unit) return s;
    if (SHORT_UNIT[unit]) {
      if (/[万亿]/.test(s) && (unit === '元' || unit === '万元' || unit === '亿元')) return s + '元';
      return s + unit;
    }
    return s;
  }

  function niceStep(raw) {
    if (!(raw > 0)) return 1;
    var exp = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var f = raw / exp;
    var nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return nf * exp;
  }

  function makeScale(values, zero, tickCount) {
    var finite = [];
    for (var i = 0; i < values.length; i++) if (isFiniteNum(values[i])) finite.push(values[i]);
    if (!finite.length) return null;
    var mn = Math.min.apply(Math, finite);
    var mx = Math.max.apply(Math, finite);
    if (zero) {
      mn = Math.min(0, mn);
      mx = Math.max(0, mx);
    } else if (mn > 0 && mx > 0 && mn / mx >= 0.28) {
      mn = Math.max(0, mn - (mx - mn) * 0.18);
    } else {
      mn = Math.min(0, mn);
    }
    if (mn === mx) {
      if (mn === 0) mx = 1;
      else { mn = Math.min(0, mn); mx = mx * 1.1; }
    }
    var step = niceStep((mx - mn) / Math.max(1, tickCount - 1));
    var lo = Math.floor(mn / step) * step;
    var hi = Math.ceil(mx / step) * step;
    if (hi === lo) hi = lo + step;
    var ticks = [];
    for (var t = lo, guard = 0; t <= hi + step * 0.001 && guard < 40; t += step, guard++) {
      ticks.push(Math.round(t * 1e6) / 1e6);
    }
    return { lo: lo, hi: hi, ticks: ticks, step: step };
  }

  function yPos(v, sc, top, ph) {
    return top + ph * (sc.hi - v) / (sc.hi - sc.lo);
  }

  function gridY(sc, left, top, pw, ph) {
    var out = '';
    var au = axisUnitOf(sc.lo, sc.hi);
    for (var i = 0; i < sc.ticks.length; i++) {
      var v = sc.ticks[i];
      var y = Math.round(yPos(v, sc, top, ph) * 10) / 10;
      out += svgEl('line', {
        x1: left, y1: y, x2: left + pw, y2: y,
        stroke: i === 0 ? '#cbd5e1' : '#e8eef7', 'stroke-width': 1
      });
      out += svgText(left - 7, y + 3.5, fmtAxisU(v, au), { 'text-anchor': 'end', 'font-size': 10, fill: '#7b8b9f' });
    }
    return out;
  }

  function xLabels(labels, xAt, y, rotate, maxChars, maxLabels) {
    var out = '';
    var n = labels.length;
    var step = 1;
    if (maxLabels && n / maxLabels > 1) step = Math.ceil(n / maxLabels);
    for (var i = 0; i < n; i += step) {
      var s = String(labels[i] == null ? '' : labels[i]);
      if (maxChars && s.length > maxChars) s = s.slice(0, maxChars - 1) + '…';
      var x = Math.round(xAt(i) * 10) / 10;
      if (rotate) {
        out += svgText(x, y, s, {
          transform: 'rotate(-40 ' + x + ' ' + y + ')',
          'text-anchor': 'end', 'font-size': 10, fill: '#7b8b9f'
        });
      } else {
        out += svgText(x, y, s, { 'text-anchor': 'middle', 'font-size': 10, fill: '#7b8b9f' });
      }
    }
    return out;
  }

  function paletteOf(block) {
    return (block && block.palette && block.palette.length ? block.palette : PALETTE).slice();
  }

  function safeColor(c, fb) {
    return (typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c)) ? c : fb;
  }

  function seriesColors(block, count) {
    var pal = paletteOf(block);
    var out = [];
    for (var i = 0; i < count; i++) {
      var s = block.series && block.series[i];
      out.push(safeColor(s && s.color, pal[i % pal.length]));
    }
    return out;
  }

  function legendHTML(series, colors) {
    if (!series || series.length < 2) return '';
    var out = '<div class="ir-legend">';
    for (var i = 0; i < series.length; i++) {
      out += '<span><i style="background:' + esc(colors[i]) + '"></i>' +
        esc(series[i].name || ('系列 ' + (i + 1))) + '</span>';
    }
    return out + '</div>';
  }

  function seriesOf(block) {
    var arr = [];
    if (block && Array.isArray(block.series)) arr = block.series;
    var labels = (block && Array.isArray(block.labels)) ? block.labels.slice() : [];
    var maxLen = 0;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && Array.isArray(arr[i].values)) maxLen = Math.max(maxLen, arr[i].values.length);
    }
    if (!labels.length) {
      for (var j = 0; j < maxLen; j++) labels.push(String(j + 1));
    }
    return { labels: labels, series: arr };
  }

  function seriesHasData(series) {
    if (!series || !series.length) return false;
    for (var i = 0; i < series.length; i++) {
      var vals = series[i] && series[i].values;
      if (!Array.isArray(vals)) continue;
      for (var j = 0; j < vals.length; j++) if (isFiniteNum(vals[j])) return true;
    }
    return false;
  }

  function allValues(series) {
    var out = [];
    for (var i = 0; i < series.length; i++) {
      var vals = series[i] && series[i].values;
      if (!Array.isArray(vals)) continue;
      for (var j = 0; j < vals.length; j++) if (isFiniteNum(vals[j])) out.push(vals[j]);
    }
    return out;
  }

  function svgWrap(W, H, inner, title) {
    return '<div class="ir-chart-canvas"><svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet"' +
      ' role="img" aria-label="' + esc(title) + '" style="display:block;width:100%;height:auto;overflow:visible">' +
      '<title>' + esc(title) + '</title>' + inner + '</svg></div>';
  }

  function drawHbar(block, W) {
    var ns = seriesOf(block);
    var labels = ns.labels;
    var series = ns.series;
    if (!seriesHasData(series) || !labels.length) return null;
    var n = labels.length;
    var fs = W < 440 ? 9.5 : 10.5;
    var maxw = 0;
    for (var li = 0; li < n; li++) maxw = Math.max(maxw, textWidth(labels[li], fs));
    var lm = Math.min(W < 480 ? 122 : 190, Math.max(62, maxw + 14));
    var rm = W < 480 ? 42 : 58;
    var top = 12;
    var bottom = 27;
    var H = Math.max(220, Math.min(W < 480 ? 430 : 330, n * (W < 480 ? 21 : 16) + top + bottom + 12));
    var ph = H - top - bottom;
    var pw = W - lm - rm;
    var vals = allValues(series);
    var sc = makeScale(vals, true, 4);
    if (!sc) return null;
    var colors = seriesColors(block, series.length);
    var multi = series.length > 1;
    var rowH = ph / n;
    var barH = Math.min(W < 480 ? 12 : 13, rowH * 0.56);
    var inner = '';
    var i, si;

    // 垂直网格
    var au = axisUnitOf(sc.lo, sc.hi);
    for (i = 0; i < sc.ticks.length; i++) {
      var gx = lm + pw * (sc.ticks[i] - sc.lo) / (sc.hi - sc.lo);
      inner += svgEl('line', {
        x1: Math.round(gx * 10) / 10, y1: top, x2: Math.round(gx * 10) / 10, y2: top + ph,
        stroke: i === 0 ? '#dbe4f0' : '#e8eef7', 'stroke-width': 1
      });
    }

    for (i = 0; i < n; i++) {
      var yc = top + rowH * (i + 0.5);
      var lab = shorten(labels[i], lm - 12, fs);
      inner += svgText(lm - 8, yc + 3.5, lab, {
        'text-anchor': 'end', 'font-size': fs, fill: '#34455c'
      });
      var groupH = barH * (multi ? series.length : 1);
      for (si = 0; si < series.length; si++) {
        var s = series[si];
        var v = s && s.values ? s.values[i] : null;
        if (!isFiniteNum(v)) continue;
        var x0 = lm + pw * (0 - sc.lo) / (sc.hi - sc.lo);
        var x1 = lm + pw * (v - sc.lo) / (sc.hi - sc.lo);
        var rx = Math.min(x0, x1);
        var rw = Math.max(1.5, Math.abs(x1 - x0));
        var by = multi ? yc - groupH / 2 + si * barH : yc - barH / 2;
        var tip = labels[i] + ' · ' + (s.name || '数值') + '：' + fmtVal(v, block.unit);
        inner += svgEl('rect', {
          x: Math.round(rx * 10) / 10, y: Math.round(by * 10) / 10,
          width: Math.round(rw * 10) / 10, height: Math.round((barH - 2) * 10) / 10,
          rx: 2, fill: colors[si], opacity: 0.92, 'data-tip': tip
        }, svgEl('title', null, esc(tip)));
        var tx = v >= 0 ? x1 + 6 : x1 - 6;
        inner += svgText(tx, by + barH / 2 + 0.5, fmtVal(v, block.unit), {
          'text-anchor': v >= 0 ? 'start' : 'end',
          'font-size': fs - 0.5, fill: '#52647a'
        });
      }
    }

    // 底轴
    inner += svgEl('line', {
      x1: lm, y1: top + ph, x2: lm + pw, y2: top + ph, stroke: '#cbd5e1', 'stroke-width': 1
    });
    for (i = 0; i < sc.ticks.length; i++) {
      var tx2 = lm + pw * (sc.ticks[i] - sc.lo) / (sc.hi - sc.lo);
      inner += svgText(tx2, H - 8, fmtAxisU(sc.ticks[i], au), {
        'text-anchor': 'middle', 'font-size': 9.5, fill: '#9aa8b8'
      });
    }
    return { h: H, inner: inner };
  }

  function drawBar(block, W, isHistogram) {
    var ns = seriesOf(block);
    var labels = ns.labels;
    var series = ns.series;
    if (!seriesHasData(series) || !labels.length) return null;
    var n = labels.length;
    var multi = series.length > 1;
    var stacked = !!block.stacked && multi;
    var fs = W < 440 ? 9.5 : 10;
    var gw0 = W / n;
    var maxLab = 0;
    for (var li = 0; li < n; li++) maxLab = Math.max(maxLab, textWidth(labels[li], fs));
    var rotate = maxLab > Math.max(22, gw0 * 0.82);
    var H = W < 440 ? 300 : 280;
    if (rotate) H += 22;
    var left = W < 440 ? 40 : 46;
    var right = 14;
    var top = 22;
    var bottom = rotate ? 60 : 38;
    var pw = W - left - right;
    var ph = H - top - bottom;
    var raw = [];
    var i, si;

    if (stacked) {
      for (i = 0; i < n; i++) {
        var sum = 0;
        for (si = 0; si < series.length; si++) {
          var vv = series[si].values ? series[si].values[i] : null;
          if (isFiniteNum(vv)) sum += vv;
        }
        raw.push(sum);
      }
    } else {
      raw = allValues(series);
    }
    var sc = makeScale(raw, true, 5);
    if (!sc) return null;
    var colors = seriesColors(block, series.length);
    var gw = pw / n;
    var barW;
    if (isHistogram) barW = Math.max(2, gw - 2);
    else if (stacked) barW = Math.min(gw * 0.6, 68);
    else if (multi) barW = Math.min((gw * 0.74) / series.length, 44);
    else barW = Math.min(gw * 0.62, 72);
    var inner = gridY(sc, left, top, pw, ph);
    var baseY = yPos(0, sc, top, ph);
    var showVals = !isHistogram && n * (multi ? series.length : 1) <= 22 && barW > 11;

    for (i = 0; i < n; i++) {
      var cx = left + gw * (i + 0.5);
      var acc = 0;
      for (si = 0; si < series.length; si++) {
        var s = series[si];
        var v = s && s.values ? s.values[i] : null;
        if (!isFiniteNum(v)) continue;
        var x, y, w, h, tip;
        if (stacked) {
          if (v < 0) continue;
          var y0 = yPos(acc, sc, top, ph);
          acc += v;
          var y1 = yPos(acc, sc, top, ph);
          x = cx - barW / 2;
          y = Math.min(y0, y1);
          w = barW;
          h = Math.max(1.5, Math.abs(y1 - y0));
          tip = labels[i] + ' · ' + (s.name || '数值') + '：' + fmtVal(v, block.unit);
        } else {
          x = multi ? cx - (barW * series.length) / 2 + si * barW : cx - barW / 2;
          y = Math.min(yPos(v, sc, top, ph), baseY);
          w = Math.max(1.5, barW - 2);
          h = Math.max(1.5, Math.abs(yPos(v, sc, top, ph) - baseY));
          tip = labels[i] + ' · ' + (s.name || '数值') + '：' + fmtVal(v, block.unit);
        }
        inner += svgEl('rect', {
          x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10,
          width: Math.round(w * 10) / 10, height: Math.round(h * 10) / 10,
          rx: isHistogram ? 0 : 2, fill: colors[si], opacity: 0.92, 'data-tip': tip
        }, svgEl('title', null, esc(tip)));
        if (showVals && !stacked) {
          var vy = yPos(v, sc, top, ph);
          inner += svgText(x + w / 2, v >= 0 ? vy - 5 : vy + 11, fmtVal(v, block.unit), {
            'text-anchor': 'middle', 'font-size': fs - 0.5, fill: '#52647a'
          });
        }
      }
      if (stacked && showVals) {
        var topV = series[series.length - 1].values[i];
        if (isFiniteNum(topV)) {
          inner += svgText(cx, yPos(raw[i], sc, top, ph) - 5, fmtVal(raw[i], block.unit), {
            'text-anchor': 'middle', 'font-size': fs - 0.5, fill: '#52647a'
          });
        }
      }
    }

    inner += xLabels(labels, function (idx) { return left + gw * (idx + 0.5); },
      H - (rotate ? 46 : 20), rotate, rotate ? 16 : 0, 0);
    return { h: H, inner: inner };
  }

  function linePath(values, xAt, sc, top, ph) {
    var d = '';
    var pen = false;
    for (var i = 0; i < values.length; i++) {
      var v = values[i];
      if (!isFiniteNum(v)) { pen = false; continue; }
      d += (pen ? 'L' : 'M') + (Math.round(xAt(i) * 10) / 10) + ' ' + (Math.round(yPos(v, sc, top, ph) * 10) / 10) + ' ';
      pen = true;
    }
    return d.trim();
  }

  function drawLine(block, W, area) {
    var ns = seriesOf(block);
    var labels = ns.labels;
    var series = ns.series;
    if (!seriesHasData(series) || !labels.length) return null;
    var n = labels.length;
    var H = W < 440 ? 270 : 280;
    var left = W < 440 ? 44 : 54;
    var right = W < 440 ? 56 : 64;
    var top = 20;
    var bottom = 37;
    var pw = W - left - right;
    var ph = H - top - bottom;
    var sc = makeScale(allValues(series), false, 5);
    if (!sc) return null;
    var colors = seriesColors(block, series.length);
    var xAt = function (i) { return n > 1 ? left + pw * i / (n - 1) : left + pw / 2; };
    var inner = gridY(sc, left, top, pw, ph);
    var defs = '';
    var i, si;

    for (si = 0; si < series.length; si++) {
      var values = series[si].values || [];
      var d = linePath(values, xAt, sc, top, ph);
      if (!d) continue;
      if (area) {
        var gid = 'g' + Math.random().toString(36).slice(2, 8);
        var first = -1, last = -1;
        for (i = 0; i < values.length; i++) {
          if (isFiniteNum(values[i])) { if (first < 0) first = i; last = i; }
        }
        var hasGap = false;
        for (i = first; i <= last; i++) if (!isFiniteNum(values[i])) { hasGap = true; break; }
        if (first >= 0 && !hasGap) {
          defs += '<defs>' + svgEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '0', y2: '1' },
            svgEl('stop', { offset: '0%', 'stop-color': colors[si], 'stop-opacity': '0.26' }) +
            svgEl('stop', { offset: '100%', 'stop-color': colors[si], 'stop-opacity': '0.02' })) + '</defs>';
          var fillD = d + ' L' + (Math.round(xAt(last) * 10) / 10) + ' ' + (top + ph) +
            ' L' + (Math.round(xAt(first) * 10) / 10) + ' ' + (top + ph) + ' Z';
          inner += svgEl('path', { d: fillD, fill: 'url(#' + gid + ')', stroke: 'none' });
        }
      }
      inner += svgEl('path', {
        d: d, fill: 'none', stroke: colors[si], 'stroke-width': 2.2,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round'
      });
      for (i = 0; i < values.length; i++) {
        var v = values[i];
        if (!isFiniteNum(v)) continue;
        var tip = labels[i] + ' · ' + (series[si].name || '数值') + '：' + fmtVal(v, block.unit);
        inner += svgEl('circle', {
          cx: Math.round(xAt(i) * 10) / 10, cy: Math.round(yPos(v, sc, top, ph) * 10) / 10,
          r: 2.8, fill: '#fff', stroke: colors[si], 'stroke-width': 1.8, 'data-tip': tip
        }, svgEl('title', null, esc(tip)));
      }
      // 末端数值
      var lastIdx = -1;
      for (i = values.length - 1; i >= 0; i--) { if (isFiniteNum(values[i])) { lastIdx = i; break; } }
      if (lastIdx >= 0) {
        var lx = xAt(lastIdx);
        var ly = yPos(values[lastIdx], sc, top, ph);
        inner += svgText(lx + 8, ly + 3.5, fmtVal(values[lastIdx], block.unit), {
          'text-anchor': 'start', 'font-size': 10, fill: colors[si], 'font-weight': 700,
          stroke: '#ffffff', 'stroke-width': 3, 'stroke-linejoin': 'round', 'paint-order': 'stroke'
        });
      }
    }

    inner += xLabels(labels, xAt, H - 14, false, 12, W < 440 ? 6 : 0);
    return { h: H, inner: defs + inner };
  }

  function mixColor(a, b, t) {
    function rgb(hex) {
      var h = hex.replace('#', '');
      if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    var ca = rgb(a), cb = rgb(b);
    var r = Math.round(ca[0] + (cb[0] - ca[0]) * t);
    var g = Math.round(ca[1] + (cb[1] - ca[1]) * t);
    var bl = Math.round(ca[2] + (cb[2] - ca[2]) * t);
    return 'rgb(' + r + ',' + g + ',' + bl + ')';
  }

  function drawDonut(block, W) {
    var ns = seriesOf(block);
    var values = ns.series.length ? ns.series[0].values : null;
    var labels = ns.labels;
    if (!Array.isArray(values) || !values.length) return null;
    var total = 0;
    var i;
    for (i = 0; i < values.length; i++) if (isFiniteNum(values[i]) && values[i] > 0) total += values[i];
    if (total <= 0) return null;
    var H = W < 440 ? 300 : 290;
    var cx = W / 2;
    var cy = H / 2 + 2;
    var R = Math.min(W * 0.3, H * 0.36);
    var Ri = R * 0.6;
    var colors = [];
    var pal = paletteOf(block);
    for (i = 0; i < values.length; i++) colors.push(pal[i % pal.length]);
    var inner = '';
    var slices = [];
    var angle = -Math.PI / 2;
    var pad = 0.012;
    for (i = 0; i < values.length; i++) {
      var v = values[i];
      if (!isFiniteNum(v) || v < 0) { v = 0; }
      var frac = v / total;
      var a0 = angle;
      var a1 = angle + frac * Math.PI * 2;
      angle = a1;
      slices.push({ label: String(labels[i] == null ? '' : labels[i]), value: v, frac: frac, a0: a0, a1: a1, color: colors[i] });
    }
    for (i = 0; i < slices.length; i++) {
      var sl = slices[i];
      if (sl.value <= 0) continue;
      var p0 = pol(cx, cy, R, sl.a0 + pad);
      var p1 = pol(cx, cy, R, sl.a1 - pad);
      var p2 = pol(cx, cy, Ri, sl.a1 - pad);
      var p3 = pol(cx, cy, Ri, sl.a0 + pad);
      var large = (sl.a1 - sl.a0) > Math.PI ? 1 : 0;
      var d = 'M' + p0 + ' A' + R + ' ' + R + ' 0 ' + large + ' 1 ' + p1 +
        ' L' + p2 + ' A' + Ri + ' ' + Ri + ' 0 ' + large + ' 0 ' + p3 + ' Z';
      var tip = sl.label + '：' + fmtVal(sl.value, block.unit) + '（' + trimZeros((sl.frac * 100).toFixed(1)) + '%）';
      inner += svgEl('path', { d: d, fill: sl.color, stroke: '#fff', 'stroke-width': 1.2, 'data-tip': tip },
        svgEl('title', null, esc(tip)));
    }
    // 引导线 + 外侧标签
    var sides = { left: [], right: [] };
    for (i = 0; i < slices.length; i++) {
      sl = slices[i];
      if (sl.value <= 0) continue;
      var mid = (sl.a0 + sl.a1) / 2;
      var side = Math.cos(mid) >= 0 ? 'right' : 'left';
      sides[side].push({
        label: sl.label, frac: sl.frac, color: sl.color, mid: mid,
        y: cy + Math.sin(mid) * (R + 12)
      });
    }
    var gap = W < 440 ? 14 : 15;
    var minY = 12;
    var maxY = H - 12;
    ['left', 'right'].forEach(function (side) {
      var arr = sides[side].sort(function (a, b) { return a.y - b.y; });
      for (var k = 0; k < arr.length; k++) {
        if (k === 0) arr[k].y = Math.max(arr[k].y, minY);
        else if (arr[k].y - arr[k - 1].y < gap) arr[k].y = arr[k - 1].y + gap;
      }
      if (arr.length && arr[arr.length - 1].y > maxY) {
        var over = arr[arr.length - 1].y - maxY;
        for (var m = 0; m < arr.length; m++) arr[m].y -= over;
      }
      for (var q = 0; q < arr.length; q++) {
        var it = arr[q];
        var px = cx + Math.cos(it.mid) * (R + 1);
        var py = cy + Math.sin(it.mid) * (R + 1);
        var ex = cx + Math.cos(it.mid) * (R + 11);
        var lx = side === 'right' ? cx + R + 26 : cx - R - 26;
        inner += svgEl('polyline', {
          points: r1(px) + ',' + r1(py) + ' ' + r1(ex) + ',' + r1(it.y) + ' ' + r1(lx) + ',' + r1(it.y),
          fill: 'none', stroke: '#c7d3e2', 'stroke-width': 1
        });
        var textStr = shorten(it.label, W < 440 ? 40 : 118, 10);
        textStr += ' ' + trimZeros((it.frac * 100).toFixed(1)) + '%';
        inner += svgText(side === 'right' ? lx + 4 : lx - 4, it.y + 3.4, textStr, {
          'text-anchor': side === 'right' ? 'start' : 'end', 'font-size': 10, fill: '#34455c'
        });
      }
    });
    // 中心合计
    inner += svgText(cx, cy + 1, fmtInt(total), {
      'text-anchor': 'middle', 'font-size': W < 440 ? 18 : 21, 'font-weight': 650, fill: '#152238'
    });
    inner += svgText(cx, cy + 17, (ns.series[0] && ns.series[0].name) || '合计', {
      'text-anchor': 'middle', 'font-size': 9.5, fill: '#7b8b9f'
    });
    return { h: H, inner: inner };
  }

  function pol(cx, cy, r, a) {
    return r1(cx + Math.cos(a) * r) + ',' + r1(cy + Math.sin(a) * r);
  }

  function r1(n) { return Math.round(n * 10) / 10; }

  function drawScatter(block, W) {
    var pts = Array.isArray(block.points) ? block.points : [];
    var good = [];
    for (var i = 0; i < pts.length; i++) {
      if (pts[i] && isFiniteNum(pts[i].x) && isFiniteNum(pts[i].y)) good.push(pts[i]);
    }
    if (!good.length) return null;
    var H = W < 440 ? 270 : 280;
    var left = W < 440 ? 44 : 54, right = 16, top = 18, bottom = 46;
    var pw = W - left - right, ph = H - top - bottom;
    var xs = [], ys = [];
    for (i = 0; i < good.length; i++) { xs.push(good[i].x); ys.push(good[i].y); }
    var sx = makeScale(xs, false, 4);
    var sy = makeScale(ys, false, 5);
    if (!sx || !sy) return null;
    var inner = gridY(sy, left, top, pw, ph);
    var xAt = function (v) { return left + pw * (v - sx.lo) / (sx.hi - sx.lo); };
    var yAt = function (v) { return yPos(v, sy, top, ph); };
    var xau = axisUnitOf(sx.lo, sx.hi);
    for (i = 0; i < sx.ticks.length; i++) {
      var tx = xAt(sx.ticks[i]);
      inner += svgEl('line', { x1: r1(tx), y1: top, x2: r1(tx), y2: top + ph, stroke: '#e8eef7', 'stroke-width': 1 });
      inner += svgText(tx, H - 22, fmtAxisU(sx.ticks[i], xau), { 'text-anchor': 'middle', 'font-size': 9.5, fill: '#9aa8b8' });
    }
    var color = safeColor((block.palette || [])[0], '#2563eb');
    for (i = 0; i < good.length; i++) {
      var p = good[i];
      var tip = (p.label ? p.label + ' · ' : '') + (block.xLabel || 'X') + '：' + fmtInt(p.x) +
        ' · ' + (block.yLabel || 'Y') + '：' + trimZeros(p.y.toFixed(1));
      inner += svgEl('circle', {
        cx: r1(xAt(p.x)), cy: r1(yAt(p.y)), r: good.length > 30 ? 3 : 3.8,
        fill: color, 'fill-opacity': 0.72, stroke: '#fff', 'stroke-width': 1, 'data-tip': tip
      }, svgEl('title', null, esc(tip)));
    }
    if (block.xLabel) {
      inner += svgText(left + pw / 2, H - 5, block.xLabel, { 'text-anchor': 'middle', 'font-size': 10, fill: '#7b8b9f' });
    }
    if (block.yLabel) {
      inner += svgText(12, top + ph / 2, block.yLabel, {
        'text-anchor': 'middle', 'font-size': 10, fill: '#7b8b9f',
        transform: 'rotate(-90 12 ' + r1(top + ph / 2) + ')'
      });
    }
    return { h: H, inner: inner };
  }

  function drawHeatmap(block, W) {
    var rows = Array.isArray(block.rows) ? block.rows : [];
    var cols = Array.isArray(block.cols) ? block.cols : [];
    var vals = Array.isArray(block.values) ? block.values : [];
    if (!rows.length || !cols.length || !vals.length) return null;
    var i, j, max = 0, any = false;
    for (i = 0; i < vals.length; i++) {
      if (!Array.isArray(vals[i])) continue;
      for (j = 0; j < vals[i].length; j++) {
        if (isFiniteNum(vals[i][j])) { any = true; max = Math.max(max, vals[i][j]); }
      }
    }
    if (!any) return null;
    var H = W < 440 ? 270 : 300;
    var left = W < 440 ? 58 : 96;
    var right = W < 440 ? 16 : 54;
    var top = 30;
    var bottom = W < 440 ? 64 : 72;
    var pw = W - left - right;
    var ph = H - top - bottom;
    var cw = pw / cols.length;
    var ch = ph / rows.length;
    var base = safeColor((block.palette || [])[0], '#2563eb');
    var inner = '';
    for (i = 0; i < rows.length; i++) {
      for (j = 0; j < cols.length; j++) {
        var v = (vals[i] && vals[i][j]) || 0;
        var t = max > 0 ? Math.max(0, Math.min(1, v / max)) : 0;
        var fill = mixColor('#f2f6ff', base, Math.pow(t, 0.82));
        var x = left + j * cw;
        var y = top + i * ch;
        var tip = String(rows[i]) + ' × ' + String(cols[j]) + '：' + fmtInt(v) + (block.unit ? ' ' + block.unit : '');
        inner += svgEl('rect', {
          x: r1(x + 2), y: r1(y + 2), width: r1(cw - 4), height: r1(ch - 4),
          rx: 4, fill: fill, 'data-tip': tip
        }, svgEl('title', null, esc(tip)));
        inner += svgText(x + cw / 2, y + ch / 2 + 4, fmtInt(v), {
          'text-anchor': 'middle', 'font-size': W < 440 ? 11 : 13,
          'font-weight': 600, fill: t > 0.56 ? '#ffffff' : '#152238'
        });
      }
    }
    for (i = 0; i < rows.length; i++) {
      inner += svgText(left - 10, top + ch * (i + 0.5) + 3.5, String(rows[i]), {
        'text-anchor': 'end', 'font-size': W < 440 ? 9.5 : 10.5, fill: '#34455c'
      });
    }
    for (j = 0; j < cols.length; j++) {
      inner += svgText(left + cw * (j + 0.5), top - 9, String(cols[j]), {
        'text-anchor': 'middle', 'font-size': W < 440 ? 9.5 : 10.5, fill: '#34455c'
      });
    }
    // 色阶图例
    var lgW = W < 440 ? Math.min(150, pw * 0.5) : 200;
    var lgX = left;
    var lgY = H - 30;
    var gid = 'h' + Math.random().toString(36).slice(2, 8);
    inner += '<defs>' + svgEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '1', y2: '0' },
      svgEl('stop', { offset: '0%', 'stop-color': mixColor('#f2f6ff', base, 0) }) +
      svgEl('stop', { offset: '100%', 'stop-color': mixColor('#f2f6ff', base, 1) })) + '</defs>';
    inner += svgText(lgX, lgY - 7, '少', { 'text-anchor': 'start', 'font-size': 9.5, fill: '#7b8b9f' });
    inner += svgText(lgX + lgW, lgY - 7, '多', { 'text-anchor': 'end', 'font-size': 9.5, fill: '#7b8b9f' });
    inner += svgEl('rect', { x: lgX, y: lgY, width: lgW, height: 8, rx: 4, fill: 'url(#' + gid + ')' });
    inner += svgText(lgX, lgY + 19, '0', { 'text-anchor': 'start', 'font-size': 9, fill: '#9aa8b8' });
    inner += svgText(lgX + lgW, lgY + 19, fmtInt(max) + (block.unit ? ' ' + block.unit : ''), {
      'text-anchor': 'end', 'font-size': 9, fill: '#9aa8b8'
    });
    return { h: H, inner: inner };
  }

  function drawRadar(block, W) {
    var ns = seriesOf(block);
    var labels = ns.labels;
    var series = ns.series;
    if (!seriesHasData(series) || labels.length < 3) return null;
    var n = labels.length;
    var H = W < 440 ? 300 : 320;
    var cx = W / 2;
    var cy = H / 2 + 4;
    var R = W < 440 ? Math.min(W * 0.32, 116) : Math.min(W * 0.3, (H - 76) / 2);
    var vals = allValues(series);
    var max = Math.max.apply(Math, vals);
    if (!(max > 0)) max = 1;
    var colors = seriesColors(block, series.length);
    var inner = '';
    var i, si, k;
    var angleAt = function (i2) { return -Math.PI / 2 + i2 * Math.PI * 2 / n; };
    for (k = 1; k <= 4; k++) {
      var ring = [];
      for (i = 0; i < n; i++) ring.push(pol(cx, cy, R * k / 4, angleAt(i)));
      inner += svgEl('polygon', {
        points: ring.join(' '), fill: 'none', stroke: '#e8eef7', 'stroke-width': 1
      });
    }
    for (i = 0; i < n; i++) {
      var a = angleAt(i);
      inner += svgEl('line', {
        x1: cx, y1: cy, x2: r1(cx + Math.cos(a) * R), y2: r1(cy + Math.sin(a) * R),
        stroke: '#e8eef7', 'stroke-width': 1
      });
      var lx = cx + Math.cos(a) * (R + 14);
      var ly = cy + Math.sin(a) * (R + 14);
      var anchor = Math.abs(Math.cos(a)) < 0.25 ? 'middle' : (Math.cos(a) > 0 ? 'start' : 'end');
      inner += svgText(lx, ly + 3.5, shorten(labels[i], W < 440 ? 52 : 90, 9.5), {
        'text-anchor': anchor, 'font-size': W < 440 ? 9 : 10, fill: '#34455c'
      });
    }
    for (si = 0; si < series.length; si++) {
      var values = series[si].values || [];
      var pts = [];
      for (i = 0; i < n; i++) {
        var v = values[i];
        if (!isFiniteNum(v)) v = 0;
        pts.push(pol(cx, cy, R * Math.max(0, Math.min(1, v / max)), angleAt(i)));
      }
      inner += svgEl('polygon', {
        points: pts.join(' '), fill: colors[si], 'fill-opacity': 0.13,
        stroke: colors[si], 'stroke-width': 2, 'stroke-linejoin': 'round'
      });
      for (i = 0; i < n; i++) {
        var vv = values[i];
        if (!isFiniteNum(vv)) continue;
        var pt = pol(cx, cy, R * Math.max(0, Math.min(1, vv / max)), angleAt(i)).split(',');
        var tip = labels[i] + ' · ' + (series[si].name || '数值') + '：' + fmtVal(vv, block.unit);
        inner += svgEl('circle', { cx: pt[0], cy: pt[1], r: 2.6, fill: colors[si], 'data-tip': tip },
          svgEl('title', null, esc(tip)));
      }
    }
    // 首个系列的点位数值，避免环图上只有形状没有刻度
    var v0 = series[0].values || [];
    for (i = 0; i < n; i++) {
      if (!isFiniteNum(v0[i])) continue;
      var a0 = angleAt(i);
      var rr = R * Math.max(0, Math.min(1, v0[i] / max)) + 10;
      var lx0 = cx + Math.cos(a0) * rr;
      var ly0 = cy + Math.sin(a0) * rr;
      var an0 = Math.abs(Math.cos(a0)) < 0.25 ? 'middle' : (Math.cos(a0) > 0 ? 'start' : 'end');
      inner += svgText(lx0, ly0 + 3, fmtAxis(v0[i]), {
        'text-anchor': an0, 'font-size': 8.5, fill: colors[0], 'font-weight': 600,
        stroke: '#ffffff', 'stroke-width': 2.6, 'paint-order': 'stroke'
      });
    }
    return { h: H, inner: inner };
  }

  function drawWaterfall(block, W) {
    var ns = seriesOf(block);
    var values = ns.series.length ? ns.series[0].values : null;
    var labels = ns.labels;
    if (!Array.isArray(values) || !values.length || !seriesHasData(ns.series)) return null;
    var H = W < 440 ? 280 : 290;
    var left = W < 440 ? 42 : 50, right = 14, top = 22, bottom = 44;
    var pw = W - left - right, ph = H - top - bottom;
    var cum = [];
    var prev = 0;
    var all = [0];
    var i;
    for (i = 0; i < values.length; i++) {
      var v = isFiniteNum(values[i]) ? values[i] : 0;
      cum.push({ from: prev, to: prev + v, delta: v });
      all.push(prev + v);
      prev += v;
    }
    var sc = makeScale(all, true, 5);
    if (!sc) return null;
    var gw = pw / Math.max(1, values.length);
    var bw = Math.min(gw * 0.62, 64);
    var inner = gridY(sc, left, top, pw, ph);
    var base = safeColor((block.palette || [])[0], '#2563eb');
    for (i = 0; i < cum.length; i++) {
      var c = cum[i];
      var x = left + gw * (i + 0.5) - bw / 2;
      var y0 = yPos(c.from, sc, top, ph);
      var y1 = yPos(c.to, sc, top, ph);
      var tip = String(labels[i] == null ? '' : labels[i]) + '：' + (c.delta >= 0 ? '+' : '') + fmtVal(c.delta, block.unit);
      inner += svgEl('rect', {
        x: r1(x), y: r1(Math.min(y0, y1)), width: r1(bw), height: r1(Math.max(1.5, Math.abs(y1 - y0))),
        rx: 2, fill: c.delta >= 0 ? base : '#e5484d', 'fill-opacity': 0.88, 'data-tip': tip
      }, svgEl('title', null, esc(tip)));
      inner += svgText(left + gw * (i + 0.5), c.delta >= 0 ? Math.min(y0, y1) - 5 : Math.max(y0, y1) + 11, (c.delta >= 0 ? '+' : '') + fmtAxis(c.delta), {
        'text-anchor': 'middle', 'font-size': 9.5, fill: '#52647a'
      });
      if (i < cum.length - 1) {
        inner += svgEl('line', {
          x1: r1(left + gw * (i + 0.5) + bw / 2), y1: r1(y1),
          x2: r1(left + gw * (i + 1.5) - bw / 2), y2: r1(y1),
          stroke: '#c7d3e2', 'stroke-width': 1, 'stroke-dasharray': '3 3'
        });
      }
    }
    inner += xLabels(labels, function (idx) { return left + gw * (idx + 0.5); }, H - 12, gw < 34, 14, 0);
    return { h: H, inner: inner };
  }

  function knownType(type) {
    return !!CHART_LABEL[type];
  }

  function drawChart(type, block, W, palette) {
    switch (type) {
      case 'hbar': return drawHbar(block, W);
      case 'bar': return drawBar(block, W, false);
      case 'histogram': return drawBar(block, W, true);
      case 'line': return drawLine(block, W, false);
      case 'area': return drawLine(block, W, true);
      case 'donut': return drawDonut(block, W);
      case 'scatter': return drawScatter(block, W);
      case 'heatmap': return drawHeatmap(block, W);
      case 'radar': return drawRadar(block, W);
      case 'waterfall': return drawWaterfall(block, W);
      default: return drawHbar(block, W);
    }
  }

  function chartFigure(block, W, idx) {
    W = Math.max(280, Math.round(W || 760));
    var type = String(block.type || 'hbar').toLowerCase();
    var requested = type;
    var fallbackNote = '';
    if (!knownType(type)) {
      fallbackNote = '图表类型「' + requested + '」暂未支持，已降级为水平条形图。';
      type = 'hbar';
    }
    var title = block.title || '图表';
    var unit = block.unit ? String(block.unit) : '';
    var note = block.note ? String(block.note) : '';
    var res = null;
    try { res = drawChart(type, block, W, paletteOf(block)); } catch (e) { res = null; }
    var body;
    if (!res) {
      body = '<div class="ir-chart-empty"><b>暂无可用数值</b><small>源数据为空或未提供，已保留图表位置</small></div>';
    } else {
      var colors = seriesColors(block, (block.series || []).length);
      body = legendHTML(block.series, colors) + svgWrap(W, res.h, res.inner, title);
    }
    var cap = '<figcaption class="ir-chart-cap"><span class="ir-chart-title">' + esc(title) + '</span>' +
      (unit ? '<span class="ir-chart-unit">单位：' + esc(unit) + '</span>' : '') + '</figcaption>';
    var notes = [];
    if (note) notes.push(note);
    if (fallbackNote) notes.push(fallbackNote);
    return '<figure class="ir-chart" data-ir-chart="' + idx + '" data-w="' + W + '" data-type="' + esc(type) + '">' +
      cap + body +
      (notes.length ? '<p class="ir-chart-note">' + notes.map(esc).join(' ') + '</p>' : '') +
      '</figure>';
  }

  /* ------------------------------------------------------------------ *
   * 2. 正文渲染
   * ------------------------------------------------------------------ */

  function renderTable(block) {
    var columns = Array.isArray(block.columns) ? block.columns : [];
    var rows = Array.isArray(block.rows) ? block.rows : [];
    if (!columns.length) {
      var width = rows.length && Array.isArray(rows[0]) ? rows[0].length : 0;
      for (var w = 0; w < width; w++) columns.push({ label: '列 ' + (w + 1), fmt: 'text', align: 'left' });
    }
    if (!columns.length) return '';
    var aligns = [];
    var i, j;
    for (i = 0; i < columns.length; i++) {
      var c = columns[i];
      aligns.push(c.align === 'right' || (!c.align && isNumFmt(c.fmt)) ? 'r' : 'l');
    }
    var minW = Math.max(440, columns.length * 84);
    var head = '<thead><tr>';
    for (i = 0; i < columns.length; i++) {
      head += '<th scope="col" class="' + aligns[i] + '">' + esc(columns[i].label || '') + '</th>';
    }
    head += '</tr></thead>';
    var body = '<tbody>';
    for (i = 0; i < rows.length; i++) {
      var row = Array.isArray(rows[i]) ? rows[i] : [];
      body += '<tr>';
      for (j = 0; j < columns.length; j++) {
        var raw = row[j];
        var text = fmtCell(raw, columns[j].fmt);
        var titleAttr = String(text).length > 16 ? ' title="' + esc(text) + '"' : '';
        if (typeof raw === 'string' && /^E\d{8}$/.test(raw)) {
          body += '<td class="' + aligns[j] + '"' + titleAttr + '><a class="ir-emp" href="/app.html?person=' + raw + '#people" title="打开 ' + raw + ' 的人才档案">' + esc(text) + '</a></td>';
        } else {
          body += '<td class="' + aligns[j] + '"' + titleAttr + '>' + esc(text) + '</td>';
        }
      }
      body += '</tr>';
    }
    body += '</tbody>';
    var foot = '';
    if (Array.isArray(block.total)) {
      foot = '<tfoot><tr>';
      for (j = 0; j < columns.length; j++) {
        foot += '<td class="' + aligns[j] + '">' + esc(fmtCell(block.total[j], columns[j].fmt)) + '</td>';
      }
      foot += '</tr></tfoot>';
    }
    var caption = block.caption ? '<caption>' + esc(block.caption) + '</caption>' : '';
    var tall = rows.length > 10 ? ' is-tall' : '';
    var html = '<div class="ir-tableblock">';
    html += '<div class="ir-tablewrap' + tall + '">';
    html += '<table class="ir-table" style="min-width:' + minW + 'px">' + caption + head + body + foot + '</table>';
    html += '</div>';
    if (block.note) html += '<p class="ir-tablenote">' + inline(block.note) + '</p>';
    html += '</div>';
    return html;
  }

  function renderCallout(block) {
    var tone = String(block.tone || '').toLowerCase();
    var cls = 'ir-callout';
    if (tone === 'warn' || tone === 'warning' || tone === 'risk') cls += ' is-warn';
    else if (tone === 'danger' || tone === 'error' || tone === 'bad') cls += ' is-danger';
    else if (tone === 'good' || tone === 'success' || tone === 'ok') cls += ' is-good';
    return '<aside class="' + cls + '">' +
      (block.title ? '<div class="ir-callout-title">' + inline(block.title) + '</div>' : '') +
      '<p>' + inline(block.text) + '</p></aside>';
  }

  function renderList(block) {
    var items = Array.isArray(block.items) ? block.items : [];
    if (!items.length) return '';
    var ordered = !!block.ordered;
    var tag = ordered ? 'ol' : 'ul';
    var lis = '';
    for (var i = 0; i < items.length; i++) {
      lis += '<li>' + inline(items[i]) + '</li>';
    }
    return '<' + tag + ' class="ir-list ' + (ordered ? 'ol' : 'ul') + '">' + lis + '</' + tag + '>';
  }

  function dropEligible(text) {
    var s = String(text == null ? '' : text).replace(/^[\s*_`#>]+/, '');
    if (!/[\u3400-\u9fff]/.test(s.charAt(0))) return false;
    // 太短的段落下沉会抢占视线，且首字容易与标点挤在一起，直接跳过。
    return s.replace(/\s+/g, '').length >= 60;
  }

  function renderBlock(block, ctx) {
    if (!block || !block.kind) return '';
    switch (block.kind) {
      case 'p':
        return '<p class="ir-p' + (ctx && ctx.drop ? ' ir-drop' : '') + '">' + inline(block.text) + '</p>';
      case 'list':
        return renderList(block);
      case 'callout':
        return renderCallout(block);
      case 'table':
        return renderTable(block);
      case 'chart':
        var idx = ctx.charts.length;
        ctx.charts.push(block);
        return chartFigure(block, ctx.width || 760, idx);
      default:
        if (typeof block.text === 'string' && block.text) {
          return '<p class="ir-p">' + inline(block.text) + '</p>';
        }
        return '';
    }
  }

  function renderSections(report, uid, charts) {
    var sections = Array.isArray(report.sections) ? report.sections : [];
    var out = '';
    for (var i = 0; i < sections.length; i++) {
      var sec = sections[i] || {};
      var no = sec.no || (i + 1);
      var id = uid + '-s' + no;
      var firstP = true;
      var blocks = Array.isArray(sec.blocks) ? sec.blocks : [];
      var body = '';
      for (var b = 0; b < blocks.length; b++) {
        var isP = blocks[b] && blocks[b].kind === 'p';
        var ctx = { charts: charts, drop: false };
        if (isP && firstP) { ctx.drop = dropEligible(blocks[b].text); firstP = false; }
        body += renderBlock(blocks[b], ctx);
      }
      out += '<section class="ir-sec" id="' + esc(id) + '" data-sec="' + esc(no) + '">' +
        '<div class="ir-sechead">' +
        '<span class="ir-secno">' + pad2(no) + '</span>' +
        '<span class="ir-seckick">' + esc(sec.kicker || '章节') + '</span>' +
        '<i class="ir-secline"></i>' +
        '</div>' +
        '<h2>' + inline(sec.heading || '') + '</h2>' +
        body +
        '</section>';
    }
    return out;
  }

  function renderMasthead(report) {
    var kpis = Array.isArray(report.kpis) ? report.kpis : [];
    var kicker = '<div class="ir-kicker">' +
      '<span class="ir-kdim">' + esc(report.dimName || '洞察') + '</span>' +
      '<span class="ir-kdot">·</span><span>' + esc(reportType(report)) + '</span>' +
      (report.refDate ? '<span class="ir-kdot">·</span><span>数据截止 ' + esc(report.refDate) + '</span>' : '') +
      '</div>';
    var kpiHTML = '';
    if (kpis.length) {
      var cols = Math.min(4, kpis.length);
      kpiHTML = '<div class="ir-kpis" style="--ir-kpi-n:' + cols + '">';
      for (var i = 0; i < kpis.length; i++) {
        var k = kpis[i] || {};
        kpiHTML += '<div class="ir-kpi"><b>' + esc(k.value) + '</b>' +
          '<span>' + esc(k.label) + '</span>' +
          (k.note ? '<small>' + esc(k.note) + '</small>' : '') + '</div>';
      }
      kpiHTML += '</div>';
    }
    return '<header class="ir-mast">' + kicker +
      '<h1>' + esc(report.name || '未命名报告') + '</h1>' +
      (report.thesis ? '<p class="ir-thesis">' + inline(report.thesis) + '</p>' : '') +
      kpiHTML +
      '</header>';
  }

  function renderFooter(report) {
    var sources = Array.isArray(report.sources) ? report.sources : [];
    var srcHTML = '';
    for (var i = 0; i < sources.length; i++) srcHTML += '<li>' + esc(sources[i]) + '</li>';
    return '<footer class="ir-foot">' +
      '<div class="ir-foot-grid">' +
      '<div><h3>数据来源</h3>' + (srcHTML ? '<ul class="ir-sources">' + srcHTML + '</ul>' : '<p>—</p>') + '</div>' +
      '<div><h3>样例与边界</h3>' +
      '<p>' + esc(report.sample || '演示数据') + '</p>' +
      '<span class="ir-foot-warn">本报告为模拟数据 · 未实测</span>' +
      '</div></div>' +
      '<p class="ir-foot-note">本页由报告 JSON 直接渲染，图表为内联 SVG；复制 Markdown 可直接引用。' +
      '所有数字只对应当前快照与所列口径，不构成对个人的评价或预测。</p>' +
      '</footer>';
  }

  function buildShell(report, uid, isOverlay) {
    var sections = Array.isArray(report.sections) ? report.sections : [];
    var charts = [];
    var toc = '';
    for (var i = 0; i < sections.length; i++) {
      var sec = sections[i] || {};
      var no = sec.no || (i + 1);
      toc += '<a class="ir-toclink" href="#' + esc(uid + '-s' + no) + '" data-ir-goto="' + esc(uid + '-s' + no) + '">' +
        '<span class="n">' + pad2(no) + '</span><span class="t">' + esc(sec.kicker || '') + ' · ' + esc(sec.heading || '') + '</span></a>';
    }
    var mobileOpts = '';
    for (i = 0; i < sections.length; i++) {
      var s2 = sections[i] || {};
      var n2 = s2.no || (i + 1);
      mobileOpts += '<option value="' + esc(uid + '-s' + n2) + '">' + pad2(n2) + ' · ' +
        esc(s2.kicker || '') + ' · ' + esc(shorten(s2.heading || '', 36, 12)) + '</option>';
    }
    var stats = [];
    if (report.chars) stats.push(fmtInt(report.chars) + ' 字');
    if (report.minutes) stats.push('约 ' + report.minutes + ' 分钟');
    if (report.chartCount) stats.push(report.chartCount + ' 图');
    var statStr = stats.join(' · ');

    var topbar = '<div class="ir-head"><div class="ir-topbar">' +
      (isOverlay ? '<button type="button" class="ir-back" data-ir-act="close" aria-label="关闭报告">' +
        '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        '<span class="lbl">返回</span></button>' : '') +
      '<div class="ir-tb-main">' +
      '<div class="ir-tb-title" title="' + esc(report.name || '') + '">' + esc(report.name || '报告') + '</div>' +
      '<span class="ir-chip">' + esc(report.dimName || '洞察') + '</span>' +
      (statStr ? '<span class="ir-stats">' + esc(statStr) + '</span>' : '') +
      '</div>' +
      '<div class="ir-actions">' +
      '<button type="button" class="ir-btn" data-ir-act="copy" aria-label="复制 Markdown">' +
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4H5.5A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>' +
      '<span class="lbl">复制 Markdown</span></button>' +
      '<button type="button" class="ir-btn" data-ir-act="print" aria-label="打印或导出 PDF">' +
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 7V3.8h9V7M5.5 14.2H4.2A1.2 1.2 0 0 1 3 13V8.2A1.2 1.2 0 0 1 4.2 7h11.6A1.2 1.2 0 0 1 17 8.2V13a1.2 1.2 0 0 1-1.2 1.2h-1.3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><rect x="5.5" y="11.5" width="9" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>' +
      '<span class="lbl">打印 / PDF</span></button>' +
      '</div></div>' +
      '<div class="ir-subbar">' +
      (statStr ? '<span class="ir-stats">' + esc(statStr) + '</span>' : '') +
      '<select class="ir-msel" aria-label="跳转章节">' +
      '<option value="">目录 · ' + sections.length + ' 节</option>' + mobileOpts + '</select>' +
      '</div>' +
      '<i class="ir-progress"><b></b></i>' +
      '</div>';

    var mast = renderMasthead(report);
    var sectionsHTML = renderSections(report, uid, charts);
    var article = '<main class="ir-article" id="' + esc(uid) + '-article" tabindex="-1">' +
      mast + '<div class="ir-secs">' + sectionsHTML + '</div>' + renderFooter(report) + '</main>';

    var html = topbar +
      '<div class="ir-shell"><div class="ir-grid">' +
      '<aside class="ir-toc" aria-label="报告目录">' +
      '<div class="ir-toc-head"><b>目录</b><small>CONTENTS</small></div>' +
      '<nav class="ir-tocnav">' + toc + '</nav>' +
      '</aside>' + article +
      '</div></div>';
    return { html: html, charts: charts };
  }

  /* ------------------------------------------------------------------ *
   * 3. 复制 Markdown
   * ------------------------------------------------------------------ */

  function mdEscapeCell(v) {
    return String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\n+/g, ' ');
  }

  function toMarkdown(report) {
    var out = [];
    out.push('# ' + (report.name || '报告'));
    out.push('');
    var meta = [];
    if (report.dimName) meta.push(report.dimName);
    meta.push(reportType(report));
    if (report.refDate) meta.push('数据截止 ' + report.refDate);
    out.push('_' + meta.join(' · ') + '_');
    if (report.scope) out.push('', '范围：' + report.scope);
    if (report.thesis) out.push('', '> ' + String(report.thesis).replace(/\n/g, '\n> '));
    var kpis = Array.isArray(report.kpis) ? report.kpis : [];
    if (kpis.length) {
      out.push('', '| 指标 | 数值 | 口径 |', '| --- | --- | --- |');
      for (var k = 0; k < kpis.length; k++) {
        out.push('| ' + mdEscapeCell(kpis[k].label) + ' | ' + mdEscapeCell(kpis[k].value) + ' | ' + mdEscapeCell(kpis[k].note) + ' |');
      }
    }
    var sections = Array.isArray(report.sections) ? report.sections : [];
    for (var i = 0; i < sections.length; i++) {
      var sec = sections[i] || {};
      var no = sec.no || (i + 1);
      out.push('', '## ' + pad2(no) + '. ' + (sec.heading || ''));
      if (sec.kicker) out.push('', '*' + sec.kicker + '*');
      var blocks = Array.isArray(sec.blocks) ? sec.blocks : [];
      for (var b = 0; b < blocks.length; b++) {
        var bl = blocks[b] || {};
        if (bl.kind === 'p') {
          out.push('', String(bl.text || ''));
        } else if (bl.kind === 'list') {
          var items = Array.isArray(bl.items) ? bl.items : [];
          out.push('');
          for (var it = 0; it < items.length; it++) {
            out.push((bl.ordered ? (it + 1) + '. ' : '- ') + String(items[it]));
          }
        } else if (bl.kind === 'callout') {
          out.push('');
          if (bl.title) out.push('> **' + bl.title + '**');
          out.push('> ' + String(bl.text || '').replace(/\n/g, '\n> '));
        } else if (bl.kind === 'table') {
          out.push('');
          var cols = Array.isArray(bl.columns) ? bl.columns : [];
          if (cols.length) {
            out.push('| ' + cols.map(function (c) { return mdEscapeCell(c.label); }).join(' | ') + ' |');
            out.push('| ' + cols.map(function (c) { return isNumFmt(c.fmt) ? '---:' : '---'; }).join(' | ') + ' |');
            var rows = Array.isArray(bl.rows) ? bl.rows : [];
            for (var r = 0; r < rows.length; r++) {
              out.push('| ' + cols.map(function (c, ci) {
                return mdEscapeCell(fmtCell(rows[r][ci], c.fmt));
              }).join(' | ') + ' |');
            }
            if (Array.isArray(bl.total)) {
              out.push('| ' + cols.map(function (c, ci) { return mdEscapeCell(fmtCell(bl.total[ci], c.fmt)); }).join(' | ') + ' |');
            }
          }
          if (bl.note) out.push('', '> ' + bl.note);
        } else if (bl.kind === 'chart') {
          out.push('', '[图] ' + (bl.title || '图表') + '（' + typeLabel(bl.type) + '）');
        }
      }
    }
    out.push('', '---', '');
    out.push(report.sample || '演示数据');
    if (Array.isArray(report.sources) && report.sources.length) {
      out.push('', '**来源**');
      for (var s = 0; s < report.sources.length; s++) out.push('- ' + report.sources[s]);
    }
    out.push('', '> 本报告为模拟数据 · 未实测');
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'readonly');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyText(text) {
    return new Promise(function (resolve, reject) {
      function fail() {
        if (fallbackCopy(text)) resolve();
        else reject(new Error('copy failed'));
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(resolve, fail);
      } else {
        fail();
      }
    });
  }

  /* ------------------------------------------------------------------ *
   * 4. 交互
   * ------------------------------------------------------------------ */

  function showToast(root, msg) {
    var t = root.querySelector('.ir-toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('on');
    if (root.__irToastTimer) clearTimeout(root.__irToastTimer);
    root.__irToastTimer = setTimeout(function () { t.classList.remove('on'); }, 2400);
  }

  function wireTooltip(root) {
    var tip = root.querySelector('.ir-tip');
    if (!tip) return;
    function hide() { tip.classList.remove('on'); }
    function move(ev) {
      var target = ev.target;
      var node = target && target.closest ? target.closest('[data-tip]') : null;
      if (!node) { hide(); return; }
      var txt = node.getAttribute('data-tip');
      if (!txt) { hide(); return; }
      tip.textContent = txt;
      tip.classList.add('on');
      var w = tip.offsetWidth;
      var h = tip.offsetHeight;
      var x = ev.clientX + 14;
      var y = ev.clientY + 16;
      if (x + w > window.innerWidth - 10) x = ev.clientX - w - 14;
      if (y + h > window.innerHeight - 10) y = ev.clientY - h - 12;
      tip.style.left = Math.max(8, x) + 'px';
      tip.style.top = Math.max(8, y) + 'px';
    }
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerleave', hide);
    root.addEventListener('scroll', hide, true);
    root.__irTipHide = hide;
  }

  function layoutCharts(root) {
    if (!root || !root.__irChartBlocks) return;
    var figs = root.querySelectorAll('[data-ir-chart]');
    for (var i = 0; i < figs.length; i++) {
      var fig = figs[i];
      var canvas = fig.querySelector('.ir-chart-canvas');
      if (!canvas) continue;
      var w = canvas.clientWidth;
      if (!w) continue;
      var last = Number(fig.getAttribute('data-w')) || 0;
      if (last && Math.abs(w - last) < 48) continue;
      var idx = Number(fig.getAttribute('data-ir-chart'));
      var block = root.__irChartBlocks[idx];
      if (!block) continue;
      var tmp = document.createElement('div');
      tmp.innerHTML = chartFigure(block, w, idx);
      var fresh = tmp.firstChild;
      if (!fresh) continue;
      if (fig.parentNode) fig.parentNode.replaceChild(fresh, fig);
    }
    if (root.__irUpdate) root.__irUpdate();
  }

  function wireReader(root, report, isOverlay) {
    wireTooltip(root);
    var scroller = isOverlay ? root.querySelector('.ir-scroller') : null;
    var head = root.querySelector('.ir-head');
    var progress = root.querySelector('.ir-progress b');
    var article = root.querySelector('.ir-article');
    var secEls = article ? article.querySelectorAll('.ir-sec') : [];
    var links = root.querySelectorAll('.ir-toclink');
    var select = root.querySelector('.ir-msel');
    var cleanups = [];

    function scrollTopNow() {
      if (scroller) return scroller.scrollTop;
      return window.pageYOffset || document.documentElement.scrollTop || 0;
    }
    function update() {
      var headH = head ? head.offsetHeight : 0;
      var cutoff = (scroller ? scroller.getBoundingClientRect().top : 0) + headH + 30;
      var active = null;
      for (var i = 0; i < secEls.length; i++) {
        var rect = secEls[i].getBoundingClientRect();
        if (rect.top <= cutoff) active = secEls[i];
        else break;
      }
      if (!active && secEls.length) active = secEls[0];
      var activeId = active ? active.id : '';
      for (var j = 0; j < links.length; j++) {
        links[j].classList.toggle('on', links[j].getAttribute('data-ir-goto') === activeId);
      }
      if (select && select.value !== activeId) select.value = activeId;
      if (progress) {
        var p = 0;
        if (scroller) {
          var max = scroller.scrollHeight - scroller.clientHeight;
          p = max > 0 ? scroller.scrollTop / max : 0;
        } else {
          var doc = document.documentElement;
          var max2 = (doc.scrollHeight || document.body.scrollHeight) - window.innerHeight;
          p = max2 > 0 ? (window.pageYOffset || doc.scrollTop) / max2 : 0;
        }
        progress.style.width = Math.max(0, Math.min(1, p)) * 100 + '%';
      }
    }
    root.__irUpdate = update;

    var raf = 0;
    function onScroll() {
      if (raf) return;
      raf = requestAnimationFrame(function () { raf = 0; update(); });
    }
    var scrollTarget = scroller || window;
    scrollTarget.addEventListener('scroll', onScroll, { passive: true });

    function goto(id) {
      var el = document.getElementById(id);
      if (!el) return;
      var headH = head ? head.offsetHeight : 0;
      if (scroller) {
        var d = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - headH - 14;
        if (scroller.scrollTo) {
          try { scroller.scrollTo({ top: scroller.scrollTop + d, behavior: 'smooth' }); }
          catch (e) { scroller.scrollTop = scroller.scrollTop + d; }
        } else {
          scroller.scrollTop = scroller.scrollTop + d;
        }
      } else {
        var d2 = el.getBoundingClientRect().top + (window.pageYOffset || 0) - headH - 14;
        if (window.scrollTo) {
          try { window.scrollTo({ top: d2, behavior: 'smooth' }); }
          catch (e2) { window.scrollTo(0, d2); }
        } else {
          window.scrollTo(0, d2);
        }
      }
    }

    for (var i = 0; i < links.length; i++) {
      links[i].addEventListener('click', function (ev) {
        ev.preventDefault();
        var id = this.getAttribute('data-ir-goto');
        if (id) goto(id);
      });
    }
    if (select) {
      select.addEventListener('change', function () {
        if (this.value) goto(this.value);
      });
    }

    function onClick(ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-ir-act]') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-ir-act');
      if (act === 'close') close();
      else if (act === 'print') { hideTip(); window.print(); }
      else if (act === 'copy') {
        var text = toMarkdown(report);
        copyText(text).then(function () {
          showToast(root, 'Markdown 已复制（' + fmtInt(report.chars || text.length) + ' 字）');
        }, function () {
          showToast(root, '复制失败，请检查浏览器剪贴板权限');
        });
      }
    }
    root.addEventListener('click', onClick);

    function hideTip() { if (root.__irTipHide) root.__irTipHide(); }
    function onResize() {
      if (root.__irResizeTimer) clearTimeout(root.__irResizeTimer);
      root.__irResizeTimer = setTimeout(function () { layoutCharts(root); }, 180);
    }
    window.addEventListener('resize', onResize);
    cleanups.push(function () { window.removeEventListener('resize', onResize); });
    cleanups.push(function () {
      scrollTarget.removeEventListener('scroll', onScroll);
      root.removeEventListener('click', onClick);
    });
    root.__irCleanup = function () {
      for (var c = 0; c < cleanups.length; c++) cleanups[c]();
      if (raf) cancelAnimationFrame(raf);
      if (root.__irResizeTimer) clearTimeout(root.__irResizeTimer);
      if (root.__irToastTimer) clearTimeout(root.__irToastTimer);
    };

    update();
    requestAnimationFrame(function () { layoutCharts(root); });
  }

  /* ------------------------------------------------------------------ *
   * 5. 打开 / 挂载 / 关闭
   * ------------------------------------------------------------------ */

  function loadingHTML() {
    return '<div class="ir-state"><span class="ir-spinner" aria-hidden="true"></span>' +
      '<p>正在加载报告…</p></div>';
  }

  function errorHTML(key, err, allowRetry) {
    var msg = err && err.message ? err.message : '未知错误';
    return '<div class="ir-state"><div class="ir-error">' +
      '<h2>报告加载失败</h2>' +
      '<p>无法读取 <code>' + esc(key) + '</code>。请确认静态服务已启动，且报告文件位于 <code>web/data/reports/</code>。</p>' +
      '<p class="ir-error-detail">' + esc(msg) + '</p>' +
      '<div class="ir-actions">' +
      (allowRetry ? '<button type="button" class="ir-btn" data-ir-act="retry">重试</button>' : '') +
      '<button type="button" class="ir-btn" data-ir-act="close">关闭</button>' +
      '</div></div></div>';
  }

  function wireErrorActions(root, key, allowRetry) {
    root.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-ir-act]') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-ir-act');
      if (act === 'close') close();
      else if (act === 'retry' && allowRetry) open(key);
    });
  }

  function lockBody() {
    if (bodyLock) return;
    bodyLock = {
      overflow: document.body.style.overflow,
      paddingRight: document.body.style.paddingRight
    };
    var sbw = window.innerWidth - document.documentElement.clientWidth;
    if (sbw > 0) document.body.style.paddingRight = sbw + 'px';
    document.body.style.overflow = 'hidden';
    document.body.classList.add('ir-overlay-open');
  }

  function unlockBody() {
    if (!bodyLock) return;
    document.body.style.overflow = bodyLock.overflow;
    document.body.style.paddingRight = bodyLock.paddingRight;
    document.body.classList.remove('ir-overlay-open');
    bodyLock = null;
  }

  function onDocKey(ev) {
    if (ev.key === 'Escape' || ev.keyCode === 27) {
      var tag = ev.target && ev.target.tagName;
      if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
      close();
    }
  }

  function fetchReport(key) {
    var url = dataUrl(key);
    if (typeof fetch !== 'function') return Promise.reject(new Error('当前浏览器不支持 fetch'));
    return fetch(url, { credentials: 'same-origin' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + res.statusText);
      return res.json();
    }).then(function (json) {
      if (!json || !Array.isArray(json.sections)) throw new Error('报告数据结构不正确');
      return json;
    });
  }

  function renderInto(root, report, isOverlay) {
    var uid = root.__irUid || nextUid();
    root.__irUid = uid;
    var scroller = root.querySelector('.ir-scroller');
    if (!scroller) return;
    var built = buildShell(report, uid, isOverlay);
    scroller.innerHTML = built.html;
    root.__irChartBlocks = built.charts;
    wireReader(root, report, isOverlay);
    if (root.__irTipHide) root.__irTipHide();
    if (isOverlay) {
      var art = root.querySelector('.ir-article');
      if (art) {
        try { art.focus({ preventScroll: true }); } catch (e) { try { art.focus(); } catch (e2) { /* ignore */ } }
      }
    }
  }

  var irPushed = false;
  function open(input) {
    close(true);
    var seq = ++openSeq;
    var isOverlay = true;
    lastFocus = document.activeElement;

    var root = document.createElement('div');
    root.className = 'ir-root is-overlay';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', (typeof input === 'object' && input && input.name) ? input.name : '报告阅读器');
    root.__irUid = nextUid();
    root.innerHTML = '<div class="ir-scroller"><div class="ir-state"><span class="ir-spinner" aria-hidden="true"></span><p>正在加载报告…</p></div></div>' +
      '<div class="ir-tip" role="status" aria-live="polite"></div><div class="ir-toast" role="status" aria-live="polite"></div>';
    document.body.appendChild(root);
    overlayRoot = root;
    try {
      if (!history.state || !history.state.__ir) { history.pushState({ __ir: 1 }, ''); irPushed = true; }
    } catch (e) { irPushed = false; }
    lockBody();
    document.addEventListener('keydown', onDocKey);

    var isKey = typeof input === 'string';
    overlayKey = isKey ? input : '';
    overlayReport = isKey ? null : input;

    function finish(report) {
      if (seq !== openSeq || !overlayRoot) return report;
      overlayReport = report;
      renderInto(overlayRoot, report, true);
      return report;
    }

    if (!isKey) {
      if (!input || typeof input !== 'object') {
        var err0 = new Error('未提供报告数据');
        var sc0 = root.querySelector('.ir-scroller');
        if (sc0) sc0.innerHTML = errorHTML('(未提供)', err0, false);
        wireErrorActions(root, '', false);
        return Promise.reject(err0);
      }
      try {
        var out = finish(input);
        return Promise.resolve(out);
      } catch (e) {
        var sc1 = root.querySelector('.ir-scroller');
        if (sc1) sc1.innerHTML = errorHTML('(对象)', e, false);
        wireErrorActions(root, '', false);
        return Promise.reject(e);
      }
    }

    try {
      var keyClean = String(input || '').replace(/\.json$/i, '');
      overlayKey = keyClean;
      return fetchReport(keyClean).then(function (report) {
        return finish(report);
      }).catch(function (err) {
        if (seq !== openSeq || !overlayRoot) return null;
        var sc = overlayRoot.querySelector('.ir-scroller');
        if (sc) sc.innerHTML = errorHTML(keyClean, err, true);
        wireErrorActions(overlayRoot, keyClean, true);
        return null;
      });
    } catch (e2) {
      var sc2 = root.querySelector('.ir-scroller');
      if (sc2) sc2.innerHTML = errorHTML(String(input), e2, true);
      wireErrorActions(root, String(input), true);
      return Promise.reject(e2);
    }
  }

  function mount(el, report) {
    var host = typeof el === 'string' ? document.querySelector(el) : el;
    if (!host || !report || typeof report !== 'object') return null;
    var old = host.querySelector(':scope > .ir-root.is-embed');
    if (old) {
      if (old.__irCleanup) old.__irCleanup();
      if (old.parentNode) old.parentNode.removeChild(old);
    }
    var root = document.createElement('div');
    root.className = 'ir-root is-embed';
    root.__irUid = nextUid();
    root.innerHTML = '<div class="ir-scroller"></div>' +
      '<div class="ir-tip" role="status" aria-live="polite"></div><div class="ir-toast" role="status" aria-live="polite"></div>';
    host.appendChild(root);
    renderInto(root, report, false);
    return root;
  }

  function close(fromPop) {
    openSeq += 1;
    var hadOverlay = !!overlayRoot;
    if (overlayRoot) {
      if (overlayRoot.__irCleanup) overlayRoot.__irCleanup();
      if (overlayRoot.parentNode) overlayRoot.parentNode.removeChild(overlayRoot);
    }
    overlayRoot = null;
    overlayReport = null;
    overlayKey = '';
    document.removeEventListener('keydown', onDocKey);
    unlockBody();
    if (hadOverlay && !fromPop && irPushed && history.state && history.state.__ir) { irPushed = false; try { history.back(); } catch (e) { } }
    if (!overlayRoot) irPushed = false;
    if (lastFocus && lastFocus.focus) {
      try { lastFocus.focus({ preventScroll: true }); } catch (e) { try { lastFocus.focus(); } catch (e2) { /* ignore */ } }
    }
  }

  window.addEventListener('popstate', function () {
    if (overlayRoot) close(true);
  });

  window.InsightReport = {
    open: open,
    mount: mount,
    close: close,
    toMarkdown: toMarkdown,
    version: '1.0.0'
  };
})();
