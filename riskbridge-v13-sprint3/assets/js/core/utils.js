/* ==========================================================
   通用工具层
   ========================================================== */
(function () {
  'use strict';
  const RB = (window.RB = window.RB || {});
  const U = (RB.utils = {});

  U.$ = (sel, root) => (root || document).querySelector(sel);
  U.$$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));

  U.el = function (tag, cls, html) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  };

  U.svg = function (tag, attrs) {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      for (const k in attrs) n.setAttribute(k, attrs[k]);
    }
    return n;
  };

  U.escape = function (str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  U.clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  U.fmt = {
    num(v, digits) {
      if (v == null || isNaN(v)) return '—';
      const d = digits == null ? 0 : digits;
      return Number(v).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
    },
    pct(v, digits) {
      if (v == null || isNaN(v)) return '—';
      const d = digits == null ? 2 : digits;
      return (v > 0 ? '+' : '') + Number(v).toFixed(d) + '%';
    },
    signed(v, digits) {
      if (v == null || isNaN(v)) return '—';
      return (v > 0 ? '+' : '') + Number(v).toFixed(digits == null ? 2 : digits);
    },
    money(v, unit) {
      if (v == null || isNaN(v)) return '—';
      const u = unit || '万元';
      return U.fmt.num(v, 2) + u;
    },
    date(d) {
      const x = d instanceof Date ? d : new Date(d);
      return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate());
    },
    dateShort(d) {
      const x = d instanceof Date ? d : new Date(d);
      return pad(x.getMonth() + 1) + '/' + pad(x.getDate());
    },
    time(d) {
      const x = d instanceof Date ? d : new Date(d);
      return pad(x.getHours()) + ':' + pad(x.getMinutes());
    },
    dateTime(d) {
      return U.fmt.date(d) + ' ' + U.fmt.time(d);
    }
  };

  function pad(n) { return n < 10 ? '0' + n : String(n); }
  U.pad = pad;

  U.fromNow = function (dateStr) {
    const t = new Date(dateStr).getTime();
    const diff = Date.now() - t;
    const m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' 小时前';
    const d = Math.floor(h / 24);
    if (d < 30) return d + ' 天前';
    return U.fmt.date(t);
  };

  /* 确定性伪随机：保证每次打开数据一致，便于演示复现 */
  U.rng = function (seed) {
    let s = seed >>> 0;
    return function () {
      s += 0x6D2B79F5;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  U.round = function (v, d) {
    const p = Math.pow(10, d || 0);
    return Math.round(v * p) / p;
  };

  U.debounce = function (fn, wait) {
    let timer = null;
    return function () {
      const args = arguments, ctx = this;
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(ctx, args), wait);
    };
  };

  U.throttle = function (fn, wait) {
    let last = 0, timer = null;
    return function () {
      const args = arguments, ctx = this, now = Date.now();
      const remain = wait - (now - last);
      if (remain <= 0) {
        clearTimeout(timer); timer = null;
        last = now;
        fn.apply(ctx, args);
      } else if (!timer) {
        timer = setTimeout(() => {
          last = Date.now(); timer = null;
          fn.apply(ctx, args);
        }, remain);
      }
    };
  };

  U.uid = function (prefix) {
    return (prefix || 'id') + '-' + Math.random().toString(36).slice(2, 9);
  };

  U.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  U.nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

  /* ---------------- 轻提示 ---------------- */
  const ICONS = {
    ok: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.7"/><path d="m8.5 12.2 2.4 2.4 4.6-4.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 4.5 20.5 19h-17L12 4.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M12 10v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="16.6" r=".9" fill="currentColor"/></svg>',
    err: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.7"/><path d="m9 9 6 6M15 9l-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.7"/><path d="M12 11v5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="8" r=".95" fill="currentColor"/></svg>'
  };

  U.toast = function (msg, type, title) {
    const stack = U.$('#toastStack');
    if (!stack) return;
    const t = type || 'info';
    const node = U.el('div', 'toast ' + t);
    node.innerHTML =
      '<span class="t-ic">' + (ICONS[t] || ICONS.info) + '</span>' +
      '<div><strong>' + U.escape(title || ({ ok: '操作成功', warn: '注意', err: '操作失败', info: '提示' }[t] || '提示')) +
      '</strong><span>' + U.escape(msg) + '</span></div>';
    stack.appendChild(node);
    setTimeout(() => {
      node.classList.add('is-out');
      setTimeout(() => node.remove(), 220);
    }, 3200);
  };

  /* ---------------- 数字动画 ---------------- */
  U.countUp = function (node, to, opts) {
    if (!node) return;
    const o = opts || {};
    const from = o.from == null ? 0 : o.from;
    const dur = o.duration || 700;
    const digits = o.digits == null ? 0 : o.digits;
    const suffix = o.suffix || '';
    const start = performance.now();
    const fmt = (v) => U.fmt.num(v, digits) + suffix;
    function tick(now) {
      const p = U.clamp((now - start) / dur, 0, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      node.textContent = fmt(from + (to - from) * eased);
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  };
})();