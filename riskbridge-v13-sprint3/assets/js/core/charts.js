/* ==========================================================
   轻量 SVG 图表引擎（零依赖）
   ========================================================== */
(function () {
  'use strict';
  const RB = (window.RB = window.RB || {});
  const U = RB.utils;
  const charts = (RB.charts = {});
  const registry = [];

  function mount(host, render) {
    host.__render = render;
    if (registry.indexOf(host) === -1) registry.push(host);
    render();
  }

  function smoothPath(pts) {
    if (!pts.length) return '';
    if (pts.length === 1) return 'M' + pts[0].x + ',' + pts[0].y;
    let d = 'M' + pts[0].x + ',' + pts[0].y;
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i];
      const mx = (p0.x + p1.x) / 2;
      d += ' C' + mx + ',' + p0.y + ' ' + mx + ',' + p1.y + ' ' + p1.x + ',' + p1.y;
    }
    return d;
  }

  /* 以缺失值（null）为断点分段，避免把空值连到画布外 */
  function smoothSegments(pts) {
    const segs = [];
    let cur = [];
    pts.forEach((p) => {
      if (!p || p.y == null || isNaN(p.v)) {
        if (cur.length) segs.push(cur);
        cur = [];
        return;
      }
      cur.push(p);
    });
    if (cur.length) segs.push(cur);
    return segs;
  }

  function pathFromPts(pts) {
    return smoothSegments(pts).map(smoothPath).filter(Boolean).join(' ');
  }

  function hasGap(values) {
    return (values || []).some((v) => v == null || isNaN(v));
  }

  charts.line = function (host, opts) {
    if (!host || !opts) return;
    const o = opts;
    mount(host, function () {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (!w || !h) return;
      host.innerHTML = '';

      const pad = { l: o.padLeft || 46, r: 14, t: 16, b: 26 };
      const iw = w - pad.l - pad.r;
      const ih = h - pad.t - pad.b;
      const labels = o.labels || [];
      const series = (o.series || []).filter((s) => s && s.values && s.values.length);
      if (!labels.length || !series.length) {
        host.innerHTML = '<div class="empty-state"><p>暂无数据</p></div>';
        return;
      }

      let min = Infinity, max = -Infinity;
      series.forEach((s) => s.values.forEach((v) => {
        if (v == null || isNaN(v)) return;
        if (v < min) min = v;
        if (v > max) max = v;
      }));
      if (o.threshold && o.threshold.value != null) {
        min = Math.min(min, o.threshold.value);
        max = Math.max(max, o.threshold.value);
      }
      if (!isFinite(min) || !isFinite(max)) { min = 0; max = 1; }
      if (max === min) { max = min + 1; }
      const padY = (max - min) * 0.14;
      min -= padY; max += padY;

      const n = labels.length;
      const xAt = (i) => pad.l + (n === 1 ? iw / 2 : (iw * i) / (n - 1));
      const yAt = (v) => pad.t + ih - ((v - min) / (max - min)) * ih;

      const svg = U.svg('svg', { viewBox: '0 0 ' + w + ' ' + h, preserveAspectRatio: 'none', role: 'img', 'aria-label': o.ariaLabel || '风险趋势图' });
      const defs = U.svg('defs');
      svg.appendChild(defs);

      /* 网格与 Y 轴 */
      const yTicks = 4;
      const yFmt = o.yFormat || ((v) => U.fmt.num(v, Math.abs(max - min) < 10 ? 2 : 0));
      for (let i = 0; i <= yTicks; i++) {
        const v = min + ((max - min) * i) / yTicks;
        const y = yAt(v);
        const line = U.svg('line', {
          x1: pad.l, x2: w - pad.r, y1: y, y2: y,
          stroke: i === 0 ? '#d2dde8' : '#eef2f7',
          'stroke-width': 1
        });
        svg.appendChild(line);
        if (i > 0 || o.showZeroTick) {
          const tx = U.svg('text', {
            x: pad.l - 8, y: y + 3.5, 'text-anchor': 'end',
            fill: '#96a6b6', 'font-size': 9.5, 'font-family': U.fmt ? 'inherit' : 'inherit'
          });
          tx.textContent = yFmt(v);
          svg.appendChild(tx);
        }
      }

      /* 阈值线 */
      if (o.threshold && o.threshold.value != null) {
        const ty = yAt(o.threshold.value);
        const d = 'M' + pad.l + ',' + ty + ' H' + (w - pad.r);
        svg.appendChild(U.svg('path', {
          d: d, stroke: o.threshold.color || '#c93b3b', 'stroke-width': 1.4,
          'stroke-dasharray': '5 4', fill: 'none', opacity: .85
        }));
        const label = U.svg('text', {
          x: w - pad.r - 2, y: ty - 6, 'text-anchor': 'end',
          fill: o.threshold.color || '#c93b3b', 'font-size': 9.5, 'font-weight': 600
        });
        label.textContent = o.threshold.label || '';
        svg.appendChild(label);
      }

      /* 系列 */
      series.forEach((s, si) => {
        const color = s.color || '#1a66b0';
        const pts = s.values.map((v, i) => ({ x: xAt(i), y: (v == null || isNaN(v)) ? null : yAt(v), v }));
        const d = pathFromPts(pts);

        if (s.area && !hasGap(s.values)) {
          const gid = 'lg-' + (o.id || 'c') + '-' + si;
          const grad = U.svg('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
          grad.appendChild(U.svg('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': .22 }));
          grad.appendChild(U.svg('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0 }));
          defs.appendChild(grad);
          svg.appendChild(U.svg('path', {
            d: d + ' L' + xAt(n - 1) + ',' + (pad.t + ih) + ' L' + xAt(0) + ',' + (pad.t + ih) + ' Z',
            fill: 'url(#' + gid + ')', stroke: 'none'
          }));
        }

        svg.appendChild(U.svg('path', {
          d: d, fill: 'none', stroke: color,
          'stroke-width': s.width || 2,
          'stroke-dasharray': s.dashed ? '5 4' : 'none',
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
          opacity: s.opacity == null ? 1 : s.opacity
        }));

        if (s.dots) {
          pts.forEach((p) => {
            svg.appendChild(U.svg('circle', { cx: p.x, cy: p.y, r: 2.4, fill: '#fff', stroke: color, 'stroke-width': 1.8 }));
          });
        }
      });

      /* X 轴标签 */
      const maxLabels = Math.max(2, Math.floor(iw / 58));
      const step = Math.max(1, Math.ceil(n / maxLabels));
      for (let i = 0; i < n; i += step) {
        const tx = U.svg('text', {
          x: xAt(i), y: h - 8,
          'text-anchor': i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle'),
          fill: '#96a6b6', 'font-size': 9.5
        });
        tx.textContent = labels[i];
        svg.appendChild(tx);
      }

      /* hover 层 */
      const hoverLine = U.svg('line', {
        x1: 0, x2: 0, y1: pad.t, y2: pad.t + ih,
        stroke: '#1a66b0', 'stroke-width': 1, 'stroke-dasharray': '3 3', opacity: 0
      });
      svg.appendChild(hoverLine);
      const focusDots = [];
      series.forEach((s) => {
        const c = U.svg('circle', { cx: -20, cy: -20, r: 3.6, fill: '#fff', stroke: s.color || '#1a66b0', 'stroke-width': 2, opacity: 0 });
        focusDots.push(c); svg.appendChild(c);
      });

      const overlay = U.svg('rect', { x: pad.l, y: pad.t, width: iw, height: ih, fill: 'transparent' });
      svg.appendChild(overlay);
      host.appendChild(svg);

      const tip = U.el('div', 'chart-tip');
      host.appendChild(tip);

      function onMove(e) {
        const rect = host.getBoundingClientRect();
        const px = e.clientX - rect.left;
        let idx = Math.round(((px - pad.l) / iw) * (n - 1));
        idx = U.clamp(idx, 0, n - 1);
        const x = xAt(idx);
        hoverLine.setAttribute('x1', x);
        hoverLine.setAttribute('x2', x);
        hoverLine.setAttribute('opacity', 0.5);
        focusDots.forEach((c, si) => {
          const v = series[si].values[idx];
          if (v == null || isNaN(v)) { c.setAttribute('opacity', 0); return; }
          c.setAttribute('cx', x);
          c.setAttribute('cy', yAt(v));
          c.setAttribute('opacity', 1);
        });
        let html = '<b>' + U.escape(labels[idx]) + '</b>';
        series.forEach((s, si) => {
          const v = s.values[idx];
          if (v == null) return;
          html += '<br><span style="color:' + (s.color || '#8fc9f5') + '">●</span> ' +
            U.escape(s.name) + '：<b>' + (o.tipFormat ? o.tipFormat(v, si) : U.fmt.num(v, 2)) + '</b>';
        });
        tip.innerHTML = html;
        tip.classList.add('is-on');
        const left = U.clamp(x, 60, w - 60);
        tip.style.left = left + 'px';
        let firstVal = null;
        series.forEach((s) => {
          if (firstVal == null && s.values[idx] != null && !isNaN(s.values[idx])) firstVal = s.values[idx];
        });
        tip.style.top = (firstVal == null ? pad.t : yAt(firstVal) - 12) + 'px';
      }
      function onLeave() {
        hoverLine.setAttribute('opacity', 0);
        focusDots.forEach((c) => c.setAttribute('opacity', 0));
        tip.classList.remove('is-on');
      }
      overlay.addEventListener('mousemove', onMove);
      overlay.addEventListener('mouseleave', onLeave);
      host.addEventListener('mouseleave', onLeave);
    });
  };

  /* 环形评分图 */
  charts.ring = function (host, opts) {
    if (!host) return;
    mount(host, function () {
      const size = Math.min(host.clientWidth || 120, host.clientHeight || 120) || 120;
      host.innerHTML = '';
      const v = U.clamp(opts.value == null ? 0 : opts.value, 0, 100);
      const color = opts.color || '#1a66b0';
      const stroke = opts.stroke || 9;
      const r = (size - stroke) / 2;
      const c = 2 * Math.PI * r;
      const svg = U.svg('svg', { viewBox: '0 0 ' + size + ' ' + size, width: size, height: size, role: 'img', 'aria-label': o.ariaLabel || '风险评分环' });
      svg.appendChild(U.svg('circle', {
        cx: size / 2, cy: size / 2, r: r, fill: 'none', stroke: '#eef2f7', 'stroke-width': stroke
      }));
      const arc = U.svg('circle', {
        cx: size / 2, cy: size / 2, r: r, fill: 'none', stroke: color,
        'stroke-width': stroke, 'stroke-linecap': 'round',
        'stroke-dasharray': c, 'stroke-dashoffset': c,
        transform: 'rotate(-90 ' + size / 2 + ' ' + size / 2 + ')',
        style: 'transition: stroke-dashoffset 1s cubic-bezier(.2,.8,.3,1)'
      });
      svg.appendChild(arc);
      host.appendChild(svg);
      requestAnimationFrame(() => {
        arc.setAttribute('stroke-dashoffset', c - (c * v) / 100);
      });
      if (opts.center) {
        const t = U.el('div', 'ring-center', opts.center);
        host.appendChild(t);
      }
    });
  };

  charts.refreshAll = U.debounce(function () {
    registry.forEach((host) => {
      if (!host.isConnected) return;
      if (!host.clientWidth) return;
      if (typeof host.__render === 'function') host.__render();
    });
  }, 160);

  window.addEventListener('resize', charts.refreshAll);
})();