/* ==========================================================
   风险总览：订阅智能体状态，动态刷新 KPI / 趋势 / 构成 / 风险流
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const D = RB.data;
  const ov = (RB.overview = {});

  const ICONS = {
    alert: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 4.5 20.5 19h-17L12 4.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M12 10v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="16.6" r=".9" fill="currentColor"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none"><path d="M6 3.5h8l4.5 4.5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8.5 13h7M8.5 16.5h4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    ship: '<svg viewBox="0 0 24 24" fill="none"><path d="M3.5 8.5h9v8h-9z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12.5 11h4l3 3v2.5h-7z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="6.5" cy="18.5" r="1.8" stroke="currentColor" stroke-width="1.6"/><circle cx="16.5" cy="18.5" r="1.8" stroke="currentColor" stroke-width="1.6"/></svg>',
    policy: '<svg viewBox="0 0 24 24" fill="none"><path d="M5 4.5h11a2 2 0 0 1 2 2v13H7a2 2 0 0 1-2-2V4.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 9h6M9 12.5h6M9 16h3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 19V5m0 0-5 5m5-5 5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 5v14m0 0 5-5m-5 5-5-5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    bolt: '<svg viewBox="0 0 24 24" fill="none"><path d="M13 3 5.5 13.5H11L9.8 21l7.7-10.7H12L13 3Z" fill="currentColor"/></svg>'
  };

  const TONES = {
    red: { color: '#c93b3b', glow: '#fceceb' },
    amber: { color: '#b8800a', glow: '#fdf4e0' },
    blue: { color: '#1a66b0', glow: '#eaf2fb' },
    green: { color: '#19915f', glow: '#e6f6ee' }
  };

  const KPI_VIEW = { alerts: 'fx', docs: 'docs', exposure: 'logistics', policy: 'policy' };
  const MIX_VIEW = { '汇率波动': 'fx', '物流延误': 'logistics', '单据合规': 'docs', '政策变更': 'policy' };

  let firstPaint = true;
  let bound = false;
  const hiddenSeries = {};

  ov.init = function () {
    const dateNode = U.$('#todayDate');
    if (dateNode) dateNode.textContent = U.fmt.date(D.today) + ' 09:30';

    if (RB.store) {
      RB.store.subscribe(function () {
        renderKpis();
        renderTrend();
        renderMix();
        renderFeed();
      });
    }
    if (RB.orderStore) {
      RB.orderStore.subscribe(function () {
        renderTrend();
        renderMix();
      });
    }

    renderKpis();
    renderTrend();
    renderMix();
    renderFeed();
    renderBrief();
    bind();
  };

  function renderKpis() {
    const host = U.$('#kpiGrid');
    if (!host) return;
    const animate = firstPaint;
    host.innerHTML = '';

    D.kpis.forEach((k, i) => {
      const tone = TONES[k.tone] || TONES.blue;
      const up = k.delta > 0;
      const trendCls = up ? 'trend-up' : 'trend-down';
      const arrow = up ? ICONS.up : ICONS.down;
      const note = RB.store && RB.store.notes[k.key];

      const node = U.el('article', 'kpi');
      node.style.setProperty('--kpi-color', tone.color);
      node.style.setProperty('--kpi-glow', tone.glow);
      node.setAttribute('data-kpi', k.key);
      node.setAttribute('role', 'button');
      node.setAttribute('tabindex', '0');
      node.setAttribute('aria-label', k.label + '，点击查看明细');

      node.innerHTML =
        '<div class="kpi-top"><span class="kpi-label">' + U.escape(k.label) + '</span>' +
        '<span class="kpi-ic">' + ICONS[k.icon] + '</span></div>' +
        '<div class="kpi-val"><span data-count="' + k.value + '">' + (animate ? '0' : U.fmt.num(k.value, 0)) + '</span><small>' + U.escape(k.unit) + '</small></div>' +
        '<div class="kpi-foot"><span class="' + trendCls + '">' + arrow +
        Math.abs(k.delta) + (k.key === 'exposure' ? '%' : '') + '</span><span>' + U.escape(k.deltaLabel) + '</span></div>' +
        (note
          ? '<div class="kpi-note">' + ICONS.bolt + '<span>' + U.escape(note) + '</span></div>'
          : '');

      host.appendChild(node);

      if (animate) {
        const counter = node.querySelector('[data-count]');
        setTimeout(() => {
          U.countUp(counter, k.value, { digits: 0, duration: 820 });
        }, 90 + i * 70);
      }
    });

    firstPaint = false;
  }

  function trendData() {
    if (RB.orderStore) return RB.orderStore.trend();
    return D.trend;
  }

  function renderTrend() {
    const host = U.$('#trendChart');
    if (!host) return;
    const legend = U.$('#trendLegend');
    const data = trendData();

    if (legend) {
      legend.innerHTML = data.series.map((s, i) =>
        '<span data-series="' + i + '" class="' + (hiddenSeries[s.name] ? 'is-off' : '') + '" title="点击显示 / 隐藏">' +
        '<i style="background:' + s.color + '"></i>' + U.escape(s.name) + '</span>'
      ).join('');
    }

    const visible = data.series.filter((s) => !hiddenSeries[s.name]);
    if (!visible.length) {
      host.innerHTML = '<div class="empty-state"><p>所有系列已隐藏，点击图例恢复显示</p></div>';
      return;
    }

    RB.charts.line(host, {
      id: 'trend',
      labels: data.labels,
      series: visible.map((s) => Object.assign({}, s, { width: 2 })),
      yFormat: (v) => U.fmt.num(v, 0),
      tipFormat: (v) => v + ' 分'
    });
  }

  function renderMix() {
    const host = U.$('#riskMix');
    if (!host) return;
    const items = RB.orderStore ? RB.orderStore.distribution() : [];

    host.innerHTML = items.map((it) => {
      const v = it.avg || 0;
      const lv = RB.scoring.level(v);
      return '<div class="mix-item" data-view="' + it.key + '" role="button" tabindex="0" aria-label="' + U.escape(it.name) + '，点击查看">' +
        '<div class="mix-label"><i style="background:' + it.color + '"></i>' + U.escape(it.name) + '</div>' +
        '<div class="mix-count" style="color:' + lv.color + '">平均 ' + v + ' 分 · ' + it.share + '%</div>' +
        '<div class="mix-bar"><span style="background:' + it.color + '"></span></div>' +
        '</div>';
    }).join('');

    requestAnimationFrame(() => {
      U.$$('.mix-bar span', host).forEach((bar, i) => {
        bar.style.width = U.clamp(items[i].avg || 0, 0, 100) + '%';
      });
    });
  }

  function renderFeed() {
    const host = U.$('#riskFeed');
    if (!host) return;

    const levelMeta = {
      high: { label: '高', cls: 'chip--danger', color: '#c93b3b', soft: '#fceceb' },
      mid: { label: '中', cls: 'chip--warn', color: '#b8800a', soft: '#fdf4e0' },
      low: { label: '低', cls: 'chip--ok', color: '#19915f', soft: '#e6f6ee' }
    };
    const aiMeta = { color: '#6a5acd', soft: '#efecfb' };

    const aiItems = RB.store ? RB.store.insights() : [];
    const items = aiItems.map((i) => Object.assign({}, i, { ai: true }))
      .concat(D.riskEvents.map((e) => Object.assign({}, e, { ai: false })))
      .slice(0, 7);

    host.innerHTML = items.map((e) => {
      const lm = levelMeta[e.level] || levelMeta.low;
      const mm = D.moduleMeta[e.module] || { name: '风险' };
      const mark = e.ai ? aiMeta : lm;
      const aiChip = e.ai ? '<span class="chip chip--ai">AI</span>' : '';
      return '<div class="feed-item' + (e.ai ? ' is-ai' : '') + '" data-jump-module="' + e.module + '">' +
        '<span class="feed-mark" style="background:' + mark.color + ';--mark-soft:' + mark.soft + '"></span>' +
        '<div class="feed-body"><div class="feed-title">' + U.escape(e.title) +
        aiChip +
        '<span class="chip ' + lm.cls + '">' + lm.label + '</span>' +
        '<span class="chip">' + mm.name + '</span></div>' +
        '<div class="feed-desc">' + U.escape(e.desc) + '</div></div>' +
        '<span class="feed-time">' + U.fromNow(e.at) + '</span></div>';
    }).join('');

    const sub = U.$('#riskFeedSub');
    if (sub) {
      const n = aiItems.length;
      sub.textContent = n
        ? '按影响等级排序 · AI 已复核 ' + n + ' 项，实时回写看板'
        : '按影响等级排序的最新事件';
    }
  }

  ov.briefText = function () {
    const usd = D.pairByCode('USD/CNY');
    const st = D.stats(usd.series, 30);
    const exposureWan = (RB.fx && RB.fx.state && RB.fx.state.exposure) || 120;
    /* 潜在汇兑影响（万元人民币）= 敞口(万美元) × 汇率 × 变动幅度% */
    const loss = (exposureWan * st.last * Math.abs(st.chg)) / 100;
    const highRiskDocs = D.kpis.find((k) => k.key === 'docs').value;
    /* 首页口径：订单台账读取内置种子台账（12 单），AI 复核数按演示口径固定 9 项 */
    const aiCount = 9;
    const os = RB.orderStore ? RB.orderStore.stats() : { total: 12, avg: 35, high: 3 };
    return {
      html:
        '<p><strong>整体判断：</strong>四类风险中，<span class="hl">汇兑与物流</span>处于偏高区间，单据合规风险可控但存在集中整改需求。</p>' +
        '<p><strong>汇率：</strong>USD/CNY 近 30 日累计 <span class="hl">' + U.fmt.pct(st.chg) + '</span>，年化波动率 ' + U.fmt.num(st.vol, 1) + '%。以 ' + exposureWan + ' 万美元应收敞口估算，潜在汇兑影响约 <span class="hl">' + U.fmt.num(loss, 1) + ' 万元</span>，建议本周内完成不低于 40% 的分批结汇。</p>' +
        '<p><strong>物流：</strong>红海绕行使西北欧线时效增加 10–14 天，建议对交期 ≤ 40 天的订单启用中欧班列替代方案，并附加战争险。</p>' +
        '<p><strong>单据：</strong>' + highRiskDocs + ' 份高风险单据集中在 HS 编码位数与金额勾稽，建议出运前执行双人复核。</p>' +
        '<p><strong>政策：</strong>欧盟 CBAM 季度报告窗口临近，<span class="hl-ok">建议本月 25 日前</span>完成数据归集，避免影响进口商信用。</p>' +
        '<p><strong>订单台账：</strong>累计扫描 <b>' + os.total + '</b> 单，平均综合风险 <b>' + os.avg + '</b> 分，其中高风险 <b>' + os.high + '</b> 单。</p>' +
        '<p><strong>智能体：</strong>本日已完成 <b>' + aiCount + '</b> 项 AI 复核，结论已回写至风险流与指标卡。</p>' +
        '<p class="brief-stamp">研判生成于 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false }) + ' · 数据源：RiskBridge 内置演示数据集</p>',
      text: 'USD/CNY 30日 ' + U.fmt.pct(st.chg) + '，潜在汇兑影响 ' + U.fmt.num(loss, 1) + ' 万元；红海绕行增加 10-14 天；' + highRiskDocs + ' 份高风险单据待整改；CBAM 报告窗口临近；AI 已复核 ' + aiCount + ' 项。'
    };
  };

  function renderBrief() {
    const host = U.$('#briefPanel');
    if (!host) return;
    host.innerHTML = ov.briefText().html;
    const acts = U.$('#briefActions');
    if (acts) acts.hidden = false;
  }

  ov.refreshBrief = function () {
    const host = U.$('#briefPanel');
    if (!host) return;
    host.innerHTML = '<div class="brief-skeleton"><span></span><span></span><span class="short"></span></div>';
    return U.sleep(620).then(() => {
      renderBrief();
      return true;
    });
  };

  ov.renderAll = function () {
    renderKpis();
    renderTrend();
    renderMix();
    renderFeed();
  };

  /* ---------------- 事件绑定（全部使用委托，重建 DOM 不丢监听） ---------------- */
  function bind() {
    if (bound) return;
    bound = true;

    const grid = U.$('#kpiGrid');
    if (grid) {
      grid.addEventListener('click', (e) => {
        const card = e.target.closest('[data-kpi]');
        if (!card) return;
        const view = KPI_VIEW[card.getAttribute('data-kpi')];
        if (view) RB.app.go(view);
      });
      grid.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const card = e.target.closest('[data-kpi]');
        if (!card) return;
        e.preventDefault();
        const view = KPI_VIEW[card.getAttribute('data-kpi')];
        if (view) RB.app.go(view);
      });
    }

    const legend = U.$('#trendLegend');
    if (legend) {
      legend.addEventListener('click', (e) => {
        const span = e.target.closest('[data-series]');
        if (!span) return;
        const idx = Number(span.getAttribute('data-series'));
        const data = trendData();
        const s = data.series[idx];
        if (!s) return;
        const willHide = !hiddenSeries[s.name];
        const visibleCount = data.series.filter((x) => !hiddenSeries[x.name]).length;
        if (willHide && visibleCount <= 1) {
          U.toast('至少保留一个风险系列', 'info');
          return;
        }
        if (willHide) hiddenSeries[s.name] = true;
        else delete hiddenSeries[s.name];
        renderTrend();
      });
    }

    const mix = U.$('#riskMix');
    if (mix) {
      mix.addEventListener('click', (e) => {
        const item = e.target.closest('[data-view]');
        if (item && item.getAttribute('data-view')) RB.app.go(item.getAttribute('data-view'));
      });
      mix.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const item = e.target.closest('[data-view]');
        if (item && item.getAttribute('data-view')) {
          e.preventDefault();
          RB.app.go(item.getAttribute('data-view'));
        }
      });
    }

    const feed = U.$('#riskFeed');
    if (feed) {
      feed.addEventListener('click', (e) => {
        const item = e.target.closest('[data-jump-module]');
        if (!item) return;
        const view = item.getAttribute('data-jump-module');
        if (view) RB.app.go(view);
      });
    }

    const btn = U.$('#briefBtn');
    if (btn) {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.style.opacity = '.6';
        await ov.refreshBrief();
        btn.disabled = false;
        btn.style.opacity = '';
        U.toast('已基于最新四维数据与 AI 复核结果重新生成', 'ok', '简报已更新');
      });
    }
  }
})();