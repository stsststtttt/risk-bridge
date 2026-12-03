/* ==========================================================
   汇率趋势预警模块
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const D = RB.data;
  const fx = (RB.fx = {});

  const state = (fx.state = {
    code: 'USD/CNY',
    range: 30,
    threshold: 1.5,
    exposure: 120,
    shock: -2
  });

  const ICO = {
    danger: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 4.5 20.5 19h-17L12 4.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M12 10v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="16.6" r=".9" fill="currentColor"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.6"/><path d="M12 8v4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="16.2" r=".85" fill="currentColor"/></svg>',
    ok: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.6"/><path d="m8.5 12.2 2.4 2.4 4.6-4.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  function ma(slice, win) {
    const out = [];
    for (let i = 0; i < slice.length; i++) {
      if (i < win - 1) { out.push(null); continue; }
      let sum = 0;
      for (let k = i - win + 1; k <= i; k++) sum += slice[k];
      out.push(U.round(sum / win, 4));
    }
    return out;
  }

  function currentModel() {
    const pair = D.pairByCode(state.code);
    const prices = D.slice(pair.series, state.range);
    const fullMa = ma(pair.series, 20);
    const ma20 = fullMa.slice(fullMa.length - state.range);
    const stats = D.stats(pair.series, state.range);
    const base = prices[0];
    const line = U.round(base * (1 - state.threshold / 100), 4);
    const triggered = prices[prices.length - 1] <= line;
    const last5 = prices.slice(-5);
    let downDays = 0;
    for (let i = 1; i < last5.length; i++) if (last5[i] < last5[i - 1]) downDays++;
    return { pair, prices, labels: D.labels(state.range), ma20, stats, base, line, triggered, downDays, last: prices[prices.length - 1] };
  }

  fx.init = function () {
    const panel = U.$('#view-fx');
    if (!panel) return;

    U.$$('#fxScenario button').forEach((b) => {
      const s = Number(b.getAttribute('data-shock'));
      b.textContent = s < 0 ? '人民币升值 ' + Math.abs(s) + '%' : '人民币贬值 ' + s + '%';
    });

    bindOnce();
    renderTabs();
    renderAll();
  };

  function renderTabs() {
    const host = U.$('#fxPairs');
    if (!host) return;
    host.innerHTML = D.pairs.map((p) => {
      const st = D.stats(p.series, 30);
      const active = p.code === state.code ? ' is-active' : '';
      const cls = st.chg >= 0 ? 'up' : 'down';
      return '<button class="tab-pair' + active + '" data-code="' + p.code + '">' +
        '<span class="tp-code">' + p.code + '</span>' +
        '<span class="tp-val">' + st.last.toFixed(4) + '</span>' +
        '<span class="tp-chg ' + cls + '">' + U.fmt.pct(st.chg) + '</span>' +
        '</button>';
    }).join('');
  }

  function renderAll() {
    const m = currentModel();
    renderHead(m);
    renderChart(m);
    renderAlerts(m);
    renderScenario(m);
    renderHedge(m);
    updateNavBadge(m);
  }

  function updateNavBadge(m) {
    const badge = U.$('#badgeFx');
    if (!badge) return;
    const danger = m.triggered || m.stats.vol > 8;
    badge.textContent = danger ? '高' : '3';
    badge.style.background = danger ? 'rgba(201,59,59,.9)' : '';
  }

  function renderHead(m) {
    const pair = m.pair;
    const st = m.stats;
    const label = U.$('#fxPairLabel');
    const price = U.$('#fxPrice');
    const delta = U.$('#fxDelta');
    const note = U.$('#fxNote');
    const statsHost = U.$('#fxStats');
    if (label) label.textContent = pair.label + ' · ' + state.range + ' 天窗口';
    if (price) price.textContent = st.last.toFixed(4);
    if (delta) {
      delta.textContent = U.fmt.pct(st.chg);
      delta.className = 'fx-delta ' + (st.chg >= 0 ? 'up' : 'down');
    }
    if (note) {
      const parts = String(pair.label || pair.code).split('/');
      const baseName = (parts[0] || pair.code).replace(/\(.*?\)/g, '').trim();
      const quoteName = (parts[1] || '人民币').trim();
      const dir = st.chg < 0
        ? baseName + '兑' + quoteName + '下行，' + quoteName + '相对走强，出口收汇折算减少'
        : baseName + '兑' + quoteName + '上行，' + quoteName + '相对走弱，出口收汇折算增加';
      note.textContent = pair.note + ' · ' + dir;
    }
    if (statsHost) {
      const volCls = st.vol > 8 ? 'danger' : st.vol > 5 ? 'warn' : '';
      statsHost.innerHTML =
        '<div class="fx-stat"><span>年化波动率</span><strong class="' + volCls + '">' + U.fmt.num(st.vol, 1) + '%</strong></div>' +
        '<div class="fx-stat"><span>区间最高</span><strong>' + st.high.toFixed(4) + '</strong></div>' +
        '<div class="fx-stat"><span>区间最低</span><strong>' + st.low.toFixed(4) + '</strong></div>' +
        '<div class="fx-stat"><span>MA20</span><strong>' + st.ma20.toFixed(4) + '</strong></div>';
    }
  }

  function renderChart(m) {
    const host = U.$('#fxChart');
    if (!host) return;
    RB.charts.line(host, {
      id: 'fx',
      labels: m.labels,
      series: [
        { name: '即期汇率', color: '#1a66b0', values: m.prices, area: true, width: 2.2 },
        { name: 'MA20', color: '#94a9bd', values: m.ma20, width: 1.4, dashed: true }
      ],
      threshold: {
        value: m.line,
        label: '预警线 ' + m.line.toFixed(4),
        color: '#c93b3b'
      },
      yFormat: (v) => v.toFixed(3),
      tipFormat: (v) => v.toFixed(4)
    });
  }

  function renderAlerts(m) {
    const host = U.$('#fxAlerts');
    if (!host) return;
    const st = m.stats;
    const items = [];

    if (m.triggered) {
      items.push({
        cls: 'is-danger', ic: ICO.danger,
        title: '已触发汇兑损失预警',
        desc: state.range + ' 日累计 ' + U.fmt.pct(st.chg) + '，突破 ' + state.threshold.toFixed(1) + '% 阈值'
      });
    } else {
      items.push({
        cls: 'is-ok', ic: ICO.ok,
        title: '未触及汇兑预警线',
        desc: '当前距预警线尚有 ' + U.fmt.num(((st.last - m.line) / m.line) * 100, 2) + '% 缓冲'
      });
    }

    if (st.vol > 8) {
      items.push({ cls: 'is-danger', ic: ICO.danger, title: '波动率进入高位', desc: '年化波动率 ' + U.fmt.num(st.vol, 1) + '%，建议缩小单次结汇比例' });
    } else if (st.vol > 5) {
      items.push({ cls: 'is-warn', ic: ICO.warn, title: '波动率中等偏高', desc: '年化 ' + U.fmt.num(st.vol, 1) + '%，可考虑期权组合管理尾部风险' });
    } else {
      items.push({ cls: 'is-ok', ic: ICO.ok, title: '波动率处于舒适区间', desc: '年化 ' + U.fmt.num(st.vol, 1) + '%，远期结汇成本可控' });
    }

    if (m.downDays >= 4) {
      items.push({ cls: 'is-warn', ic: ICO.warn, title: '短期趋势持续下行', desc: '近 5 个交易日中 ' + m.downDays + ' 日下跌，建议加快结汇节奏' });
    } else if (m.downDays === 0) {
      items.push({ cls: 'is-warn', ic: ICO.warn, title: '短期趋势持续上行', desc: '近 5 个交易日全部上涨，可适度延后结汇' });
    }

    host.innerHTML = items.map((it) =>
      '<div class="alert-item ' + it.cls + '">' + it.ic + '<div><strong>' + it.title + '</strong><span>' + it.desc + '</span></div></div>'
    ).join('');

    const stateChip = U.$('#fxRuleState');
    if (stateChip) {
      stateChip.textContent = m.triggered ? '已触发' : '监控中';
      stateChip.className = 'chip ' + (m.triggered ? 'chip--danger' : '');
    }
  }

  function renderScenario(m) {
    const host = U.$('#fxScenarioOut');
    if (!host) return;
    const rate = m.last;
    const exposureUSD = state.exposure * 10000;
    const shock = state.shock;
    const pnlUSD = exposureUSD * (shock / 100);
    const pnlCNY = pnlUSD * rate;
    const loss = pnlCNY < 0;
    const label = shock < 0 ? '人民币升值 ' + Math.abs(shock) + '%' : '人民币贬值 ' + shock + '%';
    const absWan = Math.abs(pnlCNY) / 10000;
    const pctOfExposure = (Math.abs(pnlCNY) / (exposureUSD * rate)) * 100;
    host.innerHTML =
      '<div class="so-label">情景：' + label + ' · 美元应收敞口 ' + state.exposure + ' 万美元</div>' +
      '<div class="so-amount ' + (loss ? 'loss' : 'gain') + '">' + (loss ? '−' : '+') + U.fmt.num(absWan, 1) + ' 万元</div>' +
      '<div class="so-desc">相当于敞口金额的 ' + U.fmt.num(pctOfExposure, 2) + '%。' +
      (loss
        ? '若未做套保，该部分将直接侵蚀净利率；建议至少锁定 40% 敞口。'
        : '人民币走弱对出口收汇有利，可适度延后结汇以获取更好价格，但需设置止盈线。') +
      '</div>';
  }

  function renderHedge(m) {
    const host = U.$('#fxHedge');
    if (!host) return;
    const st = m.stats;
    const highVol = st.vol > 8;
    const trendDown = st.chg < -state.threshold;

    const rec1 = trendDown ? '强烈推荐' : highVol ? '推荐' : '适用';
    const rec2 = highVol ? '推荐' : '观察';
    const rec3 = !trendDown ? '推荐' : '备选';

    const cards = [
      {
        title: '远期结汇', tag: rec1,
        desc: '与银行锁定 30–90 天远期汇率，消除未来现金流不确定性。当前建议锁定 ' + (trendDown ? '50%–60%' : '30%–40%') + ' 敞口。',
        meta: ['成本：点差 0.15%–0.3%', '期限：1–6 个月']
      },
      {
        title: '外汇期权组合', tag: rec2,
        desc: '买入看跌期权设置结汇保底价，同时保留人民币走弱时的收益空间，适合波动率 ' + U.fmt.num(st.vol, 1) + '% 的环境。',
        meta: ['结构：风险逆转', '适合：大额非刚性']
      },
      {
        title: '多币种自然对冲', tag: rec3,
        desc: '以欧元、美元收入直接支付对应币种采购与物流费用，减少结售汇次数，降低 15%–25% 的汇兑成本。',
        meta: ['方式：多币种账户', '周期：持续']
      }
    ];

    host.innerHTML = cards.map((c) =>
      '<div class="hedge"><div class="hedge-top"><strong>' + c.title + '</strong>' +
      '<span class="chip ' + (c.tag === '强烈推荐' ? 'chip--danger' : c.tag === '推荐' ? 'chip--soft' : '') + '">' + c.tag + '</span></div>' +
      '<p>' + c.desc + '</p><div class="hedge-meta">' +
      c.meta.map((t) => '<span class="chip">' + t + '</span>').join('') +
      '</div></div>'
    ).join('');
  }

  /* ---------- 供 Agent 调用的工具 ---------- */
  fx.snapshot = function (code) {
    const c = code || state.code;
    const p = D.pairByCode(c);
    const st = D.stats(p.series, 30);
    const prices = D.slice(p.series, 30);
    const line = U.round(prices[0] * (1 - state.threshold / 100), 4);
    return {
      code: p.code,
      label: p.label,
      last: st.last,
      chg30: st.chg,
      vol: st.vol,
      high: st.high,
      low: st.low,
      ma20: st.ma20,
      threshold: state.threshold,
      line: line,
      triggered: st.last <= line,
      exposure: state.exposure
    };
  };

  fx.listSnapshot = function () {
    return D.pairs.map((p) => {
      const st = D.stats(p.series, 30);
      return { code: p.code, label: p.label, last: st.last, chg30: st.chg, vol: st.vol };
    });
  };

  fx.jumpTo = function (code) {
    if (code && D.pairs.some((p) => p.code === code)) {
      state.code = code;
      renderTabs();
      renderAll();
    }
    RB.app.go('fx');
  };

  /* ---------- 事件 ---------- */
  let bound = false;
  function bindOnce() {
    if (bound) return;
    bound = true;

    const tabs = U.$('#fxPairs');
    if (tabs) {
      tabs.addEventListener('click', (e) => {
        const btn = e.target.closest('.tab-pair');
        if (!btn) return;
        state.code = btn.getAttribute('data-code');
        renderTabs();
        renderAll();
      });
    }

    const range = U.$('#fxRange');
    if (range) {
      range.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        U.$$('button', range).forEach((b) => b.classList.toggle('is-active', b === btn));
        state.range = Number(btn.getAttribute('data-range'));
        renderAll();
      });
    }

    const th = U.$('#fxThreshold');
    if (th) {
      th.addEventListener('input', () => {
        state.threshold = Number(th.value);
        const out = U.$('#fxThresholdVal');
        if (out) out.textContent = state.threshold.toFixed(1) + '%';
        renderAll();
      });
    }

    const exp = U.$('#fxExposure');
    if (exp) {
      const handler = U.debounce(() => {
        state.exposure = Math.max(1, Number(exp.value) || 1);
        renderScenario(currentModel());
      }, 260);
      exp.addEventListener('input', handler);
    }

    const scen = U.$('#fxScenario');
    if (scen) {
      scen.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        U.$$('button', scen).forEach((b) => b.classList.toggle('is-active', b === btn));
        state.shock = Number(btn.getAttribute('data-shock'));
        renderScenario(currentModel());
      });
    }
  }

  /* 智能体调用后同步模块状态（不强制切换视图） */
  fx.syncFromAgent = function (code) {
    if (!code || !D.pairs.some((p) => p.code === code)) return false;
    state.code = code;
    renderTabs();
    renderAll();
    return true;
  };

  /* 供外部（切换视图后）重绘 */
  fx.refresh = function () {
    if (!document.querySelector('#view-fx.is-active')) return;
    renderTabs();
    renderAll();
  };
})();