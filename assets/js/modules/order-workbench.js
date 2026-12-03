/* ==========================================================
   订单多智能体风控工作台（可视化看板层）
   交互主线：录入订单 → 并行扫描 → 综合评分 + 处置方案 → 导出报告
   模块二：业务校验 / 版本台账 / 阶段时间线 / 置信度解释 / 批量扫描 / 热力图
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const S = RB.scoring;
  const WB = (RB.workbench = {});

  let busy = false;
  let lastScan = null;
  let batchRows = [];
  let batchResults = [];
  let batchCancel = false;
  let batchRunning = false;

  const HEAD_MAP = {
    orderNo: ['订单号', '订单编号', 'orderno', 'no'],
    buyerCountry: ['买家国家', '国家', 'country'],
    category: ['产品品类', '品类', 'category'],
    amount: ['金额', '订单金额', 'amount'],
    currency: ['币种', 'currency'],
    incoterm: ['贸易术语', '术语', 'incoterm'],
    payment: ['结算方式', '付款方式', 'payment'],
    paymentDays: ['账期', '结算周期', 'paymentdays'],
    etaDays: ['交期', '计划交期', 'etadays'],
    docText: ['单据文本', '单据', 'doc']
  };

  /* ---------------- 表单 ---------------- */
  function selectOptions(list, valueKey, labelKey) {
    return list.map((x) => {
      const v = valueKey ? x[valueKey] : x;
      const label = labelKey ? x[labelKey] : x;
      return '<option value="' + U.escape(v) + '">' + U.escape(label) + '</option>';
    }).join('');
  }

  function fillSelects() {
    const country = U.$('#orderCountry');
    const category = U.$('#orderCategory');
    const incoterm = U.$('#orderIncoterm');
    const payment = U.$('#orderPayment');
    const currency = U.$('#orderCurrency');
    if (country) country.innerHTML = selectOptions(S.COUNTRIES, 'name', 'name');
    if (category) category.innerHTML = selectOptions(S.CATEGORIES, 'name', 'name');
    if (incoterm) incoterm.innerHTML = selectOptions(S.INCOTERMS, 'code', 'code');
    if (payment) payment.innerHTML = selectOptions(S.PAYMENTS, 'code', 'code');
    if (currency) currency.innerHTML = '<option value="USD">USD 美元</option><option value="EUR">EUR 欧元</option>' +
      '<option value="GBP">GBP 英镑</option><option value="JPY">JPY 日元</option>' +
      '<option value="AUD">AUD 澳元</option><option value="CNY">CNY 人民币</option>';
  }

  function applyOrder(o) {
    const set = (id, v) => { const n = U.$(id); if (n) n.value = v == null ? '' : v; };
    set('#orderNo', o.orderNo);
    set('#orderCountry', o.buyerCountry);
    set('#orderCategory', o.category);
    set('#orderAmount', o.amount);
    set('#orderCurrency', o.currency);
    set('#orderIncoterm', o.incoterm);
    set('#orderPayment', o.payment);
    set('#orderPaymentDays', o.paymentDays);
    set('#orderEtaDays', o.etaDays);
    set('#orderDocText', o.docText || '');
  }

  function readForm() {
    const val = (id) => { const n = U.$(id); return n ? n.value : ''; };
    return {
      orderNo: val('#orderNo').trim(),
      buyerCountry: val('#orderCountry'),
      category: val('#orderCategory'),
      amount: Number(val('#orderAmount')) || 0,
      currency: val('#orderCurrency'),
      incoterm: val('#orderIncoterm'),
      payment: val('#orderPayment'),
      paymentDays: Number(val('#orderPaymentDays')) || 30,
      etaDays: Number(val('#orderEtaDays')) || 30,
      docText: val('#orderDocText')
    };
  }

  /* ---------------- 智能体卡片 ---------------- */
  function renderAgentCards() {
    const host = U.$('#agentGrid');
    if (!host) return;
    host.innerHTML = S.AGENTS.map((a) =>
      '<div class="agent-card is-pending" data-agent="' + a.key + '">' +
      '<div class="agent-card-top">' +
      '<span class="agent-dot" style="background:' + a.color + '"></span>' +
      '<strong>' + U.escape(a.short) + '</strong>' +
      '<span class="agent-score">—</span>' +
      '</div>' +
      '<div class="agent-state">等待扫描</div>' +
      '<div class="agent-bar"><span style="background:' + a.color + '"></span></div>' +
      '<div class="agent-msg">' + U.escape(a.desc) + '</div>' +
      '</div>'
    ).join('');
  }

  function markRunning() {
    U.$$('#agentGrid .agent-card').forEach((card) => {
      card.classList.remove('is-pending', 'is-done');
      card.classList.add('is-running');
      const st = card.querySelector('.agent-state');
      if (st) st.textContent = '扫描中…';
      const msg = card.querySelector('.agent-msg');
      if (msg) msg.textContent = '正在读取订单数据并执行风险计算';
      const sc = card.querySelector('.agent-score');
      if (sc) sc.textContent = '…';
    });
  }

  function markDone(r) {
    const card = U.$('[data-agent="' + r.key + '"]');
    if (!card) return;
    const lv = S.level(r.score);
    card.classList.remove('is-running', 'is-pending');
    card.classList.add('is-done');
    card.style.setProperty('--agent-color', lv.color);
    const sc = card.querySelector('.agent-score');
    if (sc) { sc.textContent = r.score; sc.style.color = lv.color; }
    const st = card.querySelector('.agent-state');
    /* 不展示毫秒耗时：改为阶段状态 + 命中规则数 */
    if (st) st.textContent = lv.name + ' · 已完成';
    const bar = card.querySelector('.agent-bar span');
    if (bar) { bar.style.width = '100%'; bar.style.background = lv.color; }
    const msg = card.querySelector('.agent-msg');
    if (msg) msg.textContent = '命中 ' + ((r.findings || []).length) + ' 条规则 · ' + r.summary;
  }

  /* ---------------- 阶段推进时间线 ---------------- */
  function renderTimeline(mode, scan) {
    const host = U.$('#agentTimeline');
    if (!host) return;
    const results = (scan && scan.results) || [];
    host.innerHTML = '<div class="tl-list">' + S.AGENTS.map((a) => {
      const r = results.find((x) => x.key === a.key);
      let stage = 0;
      if (r) stage = 3;
      else if (mode === 'analyze') stage = 2;
      else if (mode === 'receive') stage = 1;
      const cls = stage === 3 ? 'is-done' : stage === 2 ? 'is-run' : stage === 1 ? 'is-recv' : 'is-idle';
      const detail = r
        ? '完成 · 命中 ' + ((r.findings || []).length) + ' 条规则 · 子分 ' + r.score
        : (stage === 2 ? '分析中…' : stage === 1 ? '已接收订单' : '等待启动');
      return '<div class="tl-row ' + cls + '">' +
        '<span class="tl-name"><i style="background:' + a.color + '"></i>' + U.escape(a.short) + '</span>' +
        '<span class="tl-stages"><b class="s1">接收</b><b class="s2">分析</b><b class="s3">完成</b></span>' +
        '<span class="tl-detail">' + U.escape(detail) + '</span>' +
        '</div>';
    }).join('') + '</div>';
  }

  /* ---------------- 结果渲染 ---------------- */
  function renderScore(scan) {
    const ring = U.$('#orderScoreRing');
    const val = U.$('#orderScoreVal');
    const chip = U.$('#orderLevelChip');
    const side = U.$('#orderScoreSide');
    if (!ring || !val) return;
    ring.setAttribute('role', 'img');

    if (!scan) {
      ring.style.setProperty('--pct', '0%');
      ring.setAttribute('aria-label', '综合风险分：待扫描');
      val.textContent = '—';
      if (chip) { chip.textContent = '待扫描'; chip.className = 'chip'; }
      if (side) side.innerHTML = '<p class="order-hint">录入订单后点击「开始多智能体扫描」，四个智能体将并行计算并汇总综合风险分。</p>';
      return;
    }

    const lv = scan.level || S.level(scan.total);
    ring.setAttribute('aria-label', '综合风险分 ' + (scan.total == null ? '—' : scan.total) + '，' + lv.name + '，满分 100');
    ring.style.setProperty('--pct', scan.total + '%');
    ring.style.setProperty('--ring-color', lv.color);
    val.textContent = scan.total == null ? '—' : scan.total;
    if (chip) {
      chip.textContent = lv.name + (scan.total != null ? ' · ' + scan.total + ' 分' : '');
      chip.className = 'chip ' + lv.cls;
    }

    if (side) {
      const contribs = scan.contributions || [];
      const sum = contribs.reduce((a, c) => a + (c.contribution || 0), 0) || 1;
      const top = contribs.slice().sort((a, b) => (b.contribution || 0) - (a.contribution || 0))[0];
      const conf = scan.confidence || { docs: 1, fx: 1, logistics: 1, policy: 1 };
      side.innerHTML =
        '<div class="contrib-list">' +
        contribs.map((c) =>
          '<div class="contrib">' +
          '<span class="contrib-name"><i style="background:' + c.color + '"></i>' + U.escape(c.name) + '</span>' +
          '<span class="contrib-weight">' + Math.round((c.weight || 0) * 100) + '%</span>' +
          '<strong>' + (c.score == null ? '—' : c.score) + '</strong>' +
          '</div>'
        ).join('') +
        '</div>' +
        '<div class="contrib-stack" aria-label="风险贡献堆叠条">' +
        contribs.map((c) =>
          '<span title="' + U.escape(c.name) + ' 贡献 ' + (c.contribution || 0) + ' 分" style="width:' +
          Math.max(0, (c.contribution || 0) / sum * 100) + '%;background:' + c.color + '"></span>').join('') +
        '</div>' +
        (top ? '<p class="contrib-explain">最高风险维度：<b>' + U.escape(top.name) + '</b>（' +
          top.score + ' × ' + Math.round((top.weight || 0) * 100) + '% = ' + (top.contribution || 0) + ' 分）</p>' : '') +
        '<p class="contrib-conf">评分置信度：单据 ' + Math.round(conf.docs * 100) + '% · 汇率 ' +
          Math.round(conf.fx * 100) + '% · 物流 ' + Math.round(conf.logistics * 100) + '% · 政策 ' +
          Math.round(conf.policy * 100) + '%' +
          (conf.docs < 1 ? '（未提供单据文本，单据维已降权）' : '') + '</p>' +
        '<p class="contrib-note">综合分 = Σ（风险分 × 有效权重），≥65 高 · 40–64 中 · &lt;40 低</p>';
    }
  }

  function renderBusiness(business) {
    if (!business || !business.length) return '';
    return '<div class="biz-check"><div class="biz-head">订单业务校验 <span class="chip ' +
      (business.some((b) => b.level === 'high') ? 'chip--danger' : 'chip--warn') + '">命中 ' +
      business.length + ' 条</span></div><ul class="biz-list">' +
      business.map((b) => '<li class="lv-' + b.level + '"><b>' + U.escape(b.title) + '</b>（规则 ' +
        U.escape(b.rule) + '）<span>' + U.escape(b.desc) + '</span></li>').join('') +
      '</ul></div>';
  }

  function renderDetail(scan) {
    const host = U.$('#agentDetail');
    if (!host) return;
    if (!scan) {
      host.innerHTML = '<div class="empty-mini">扫描后展示四个智能体的命中规则与子分。</div>';
      return;
    }
    const biz = renderBusiness(scan.business);
    if (!scan.results || !scan.results.length) {
      host.innerHTML = biz + '<div class="empty-mini">该记录仅保留评分。点击台账中的「重新扫描」可生成完整明细。</div>';
      return;
    }

    host.innerHTML = biz + scan.results.map((r) => {
      const lv = S.level(r.score);
      const n = (r.findings || []).length;
      return '<div class="agent-detail-item">' +
        '<div class="ad-head">' +
        '<span class="agent-dot" style="background:' + r.color + '"></span>' +
        '<strong>' + U.escape(r.name) + '</strong>' +
        '<span class="chip ' + lv.cls + '">' + lv.name + ' · ' + r.score + '</span>' +
        '<span class="ad-hits">命中 ' + n + ' 条规则</span>' +
        '</div>' +
        '<p class="ad-sum">' + U.escape(r.summary) + '</p>' +
        '<div class="ad-metrics">' + (r.metrics || []).map((m) =>
          '<span class="ad-metric">' + U.escape(m.label) + '<b>' + U.escape(m.value) + '</b></span>').join('') + '</div>' +
        (r.findings && r.findings.length
          ? '<ul class="ad-list">' + r.findings.slice(0, 4).map((f) =>
              '<li class="lv-' + (f.level || 'mid') + '"><b>' + U.escape(f.title) + '</b><span>' + U.escape(f.desc) + '</span></li>').join('') + '</ul>'
          : '') +
        '</div>';
    }).join('');
  }

  function renderActions(scan) {
    const host = U.$('#orderActions');
    if (!host) return;
    if (!scan || !scan.actions || !scan.actions.length) {
      host.innerHTML = '<div class="empty-mini">扫描完成后，这里汇总四个智能体的处置建议，按优先级排序。</div>';
      return;
    }
    host.innerHTML = scan.actions.map((a, i) =>
      '<div class="order-action">' +
      '<span class="oa-pri p' + (a.priority || 3) + '">P' + (a.priority || 3) + '</span>' +
      '<div class="oa-body"><div class="oa-title">' + (i + 1) + '. ' + U.escape(a.title) + '</div>' +
      '<div class="oa-desc">' + U.escape(a.desc) + '</div>' +
      '<div class="oa-src"><i style="background:' + (a.color || '#1a66b0') + '"></i>' + U.escape(a.agent || '综合') + '</div>' +
      '</div></div>'
    ).join('');
  }

  function setExportEnabled(on, data) {
    ['#orderExportBtn', '#orderExportHtmlBtn', '#orderShareBtn'].forEach((sel) => {
      const b = U.$(sel);
      if (b) b.disabled = !on;
    });
    const btn = U.$('#orderExportBtn');
    if (on && data && btn) btn.setAttribute('data-ready', '1');
  }

  function reportData() {
    const data = lastScan || RB.orderStore.latest();
    if (!data) return null;
    return data.results ? data : RB.orchestrator.fromRecord(data);
  }

  /* ---------------- 台账 ---------------- */
  const ledgerState = { q: '', country: '', level: '', sort: 'latest' };

  function populateCountryFilter() {
    const sel = U.$('#ledgerCountry');
    if (!sel) return;
    const cur = ledgerState.country;
    const countries = [];
    RB.orderStore.latestByOrder().forEach((r) => {
      if (r.buyerCountry && countries.indexOf(r.buyerCountry) < 0) countries.push(r.buyerCountry);
    });
    sel.innerHTML = '<option value="">全部国家</option>' + countries.map((c) =>
      '<option value="' + U.escape(c) + '"' + (c === cur ? ' selected' : '') + '>' + U.escape(c) + '</option>').join('');
  }

  function filteredLedger() {
    const q = ledgerState.q.trim().toLowerCase();
    let out = RB.orderStore.latestByOrder().filter((r) => {
      if (ledgerState.country && r.buyerCountry !== ledgerState.country) return false;
      if (ledgerState.level && S.level(r.total).key !== ledgerState.level) return false;
      if (q) {
        const hay = [r.orderNo, r.buyerCountry, r.category].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    if (ledgerState.sort === 'high') out = out.slice().sort((a, b) => b.total - a.total);
    else if (ledgerState.sort === 'low') out = out.slice().sort((a, b) => a.total - b.total);
    else out = out.slice().sort((a, b) => new Date(b.scannedAt) - new Date(a.scannedAt));
    return out;
  }

  function exportLedgerCSV() {
    const list = filteredLedger();
    if (!list.length) { U.toast('当前筛选结果为空，无法导出', 'warn'); return; }
    const head = ['订单号', '版本', '国家', '品类', '金额', '币种', '单据', '汇率', '物流', '政策', '综合分', '评级', '扫描时间'];
    const lines = [head.join(',')].concat(list.map((r) => {
      const lv = S.level(r.total);
      const sc = r.scores || {};
      return [r.orderNo, r.version || 'v1', r.buyerCountry, r.category, r.amount, r.currency,
        sc.docs, sc.fx, sc.logistics, sc.policy, r.total, lv.name, U.fmt.dateTime(r.scannedAt)]
        .map((x) => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"').join(',');
    }));
    download('riskbridge-ledger-filtered.csv', '\ufeff' + lines.join('\n'));
    U.toast('已导出当前筛选结果 ' + list.length + ' 条', 'ok');
  }

  const BREAKDOWN_ADVICE = {
    docs: { short: '补齐 HS 编码与单据字段', full: '暂缓出运，先补齐 HS 编码、金额勾稽与贸易术语等单据字段' },
    fx: { short: '锁定汇率或分批结汇', full: '对美元敞口分批结汇或使用远期锁定汇率，控制汇兑损失' },
    logistics: { short: '评估替代航线', full: '暂缓出运并评估替代航线，预留 10–14 天绕行时效' },
    policy: { short: '核对政策合规', full: '核对目的国政策与认证要求，补齐原产地证与合规文件' }
  };

  function openScoreBreakdown(id) {
    const rec = RB.orderStore.findById(id) || RB.orderStore.findByNo(id);
    if (!rec) return;
    const conf = rec.confidence || { docs: 1, fx: 1, logistics: 1, policy: 1 };
    const eff = S.effectiveWeights(conf);
    const scores = rec.scores || {};
    const lv = S.level(rec.total);
    const rows = S.AGENTS.map((a) => {
      const sc = scores[a.key] == null ? null : scores[a.key];
      const w = eff[a.key] || 0;
      const contrib = sc == null ? 0 : Math.round(sc * w * 10) / 10;
      return '<tr><td><i class="sb-dot" style="background:' + a.color + '"></i>' + U.escape(a.short) + '</td>' +
        '<td>' + (sc == null ? '—' : sc) + '</td>' +
        '<td>' + Math.round(w * 100) + '%</td>' +
        '<td>' + contrib + '</td></tr>';
    }).join('');
    const expr = S.AGENTS.map((a) => {
      const sc = scores[a.key] == null ? '—' : scores[a.key];
      return sc + '×' + (eff[a.key] || 0).toFixed(2);
    }).join(' + ') + ' = ' + (rec.total == null ? '—' : rec.total);
    const ranked = S.AGENTS.map((a) => ({ key: a.key, v: Number(scores[a.key]) || 0 })).sort((x, y) => y.v - x.v);
    const a1 = BREAKDOWN_ADVICE[ranked[0].key];
    const a2 = BREAKDOWN_ADVICE[ranked[1].key];
    const advice = '建议：' + a1.full + '；同时' + a2.short + '。';

    const old = U.$('#scoreBreakdownModal');
    if (old) old.remove();
    const modal = document.createElement('div');
    modal.className = 'modal-backdrop';
    modal.id = 'scoreBreakdownModal';
    modal.innerHTML = '<div class="modal modal--wide" role="dialog" aria-modal="true" aria-labelledby="sbTitle">' +
      '<header class="modal-head"><div><h2 id="sbTitle">评分构成 · ' + U.escape(rec.orderNo) + '</h2>' +
      '<p>' + U.escape(rec.buyerCountry) + ' · ' + U.escape(rec.category) + ' · ' + U.escape(rec.version || 'v1') + '</p></div>' +
      '<button class="icon-btn" data-sb-close aria-label="关闭评分构成"><span aria-hidden="true">✕</span></button></header>' +
      '<div class="modal-body"><div class="sb-hero"><span class="sb-total" style="color:' + lv.color + '">' + (rec.total == null ? '—' : rec.total) + '</span>' +
      '<span class="chip ' + lv.cls + '">' + lv.name + '</span><span class="sb-eq">' + U.escape(expr) + '</span></div>' +
      '<table class="ledger-table"><thead><tr><th>维度</th><th>风险分</th><th>有效权重</th><th>加权贡献</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<p class="sb-advice">' + U.escape(advice) + '</p>' +
      '<p class="sb-note">评分置信度：单据 ' + Math.round(conf.docs * 100) + '% · 汇率 ' + Math.round(conf.fx * 100) +
      '% · 物流 ' + Math.round(conf.logistics * 100) + '% · 政策 ' + Math.round(conf.policy * 100) + '%</p></div>' +
      '<footer class="modal-foot"><span>综合分 = Σ（风险分 × 有效权重）</span>' +
      '<button class="btn btn-primary" data-sb-close>关闭</button></footer></div>';
    document.body.appendChild(modal);
    modal.querySelectorAll('[data-sb-close]').forEach((b) => b.addEventListener('click', () => modal.remove()));
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  }

  /* ---------------- 人机协同状态（localStorage 持久化） ---------------- */
  const COLLAB_KEY = 'rb_collab_v1';
  const LEDGER_REPORT_CSS = [
    'body{font-family:"PingFang SC","Microsoft YaHei",Arial,sans-serif;color:#0d2233;margin:0;padding:28px 34px;font-size:12px;line-height:1.7}',
    'h1{font-size:18px;margin:0 0 6px}h1 small{font-size:11px;color:#8b9cad;font-weight:500}',
    '.meta{font-size:10.5px;color:#8b9cad;margin:0 0 14px}',
    '.stats{display:flex;gap:20px;flex-wrap:wrap;background:#fafcfe;border:1px solid #e3eaf2;border-radius:10px;padding:12px 14px;margin-bottom:14px}',
    '.stats span{font-size:11px;color:#55677a}.stats b{font-size:18px;color:#0d2233;margin-right:4px}',
    'table{width:100%;border-collapse:collapse;font-size:11px}th{background:#f1f5f9;text-align:left;padding:7px 9px;border-bottom:1px solid #e3eaf2;color:#55677a}',
    'td{padding:7px 9px;border-bottom:1px solid #eef2f7}h2{font-size:13px;margin:18px 0 6px}ul{margin:0;padding-left:16px;font-size:10.5px;color:#55677a}li{margin-bottom:3px}'
  ].join('');

  let collab = {};
  try {
    const raw = localStorage.getItem(COLLAB_KEY);
    collab = raw ? JSON.parse(raw) : {};
  } catch (e) { collab = {}; }
  if (!collab || typeof collab !== 'object') collab = {};

  function saveCollab() {
    try { localStorage.setItem(COLLAB_KEY, JSON.stringify(collab)); } catch (e) { /* 隐私模式忽略 */ }
  }
  function collabOf(orderNo) {
    const k = String(orderNo || '').toUpperCase();
    if (!collab[k]) collab[k] = {};
    return collab[k];
  }
  function adviceFor(rec) {
    const ranked = S.AGENTS.map((a) => ({ key: a.key, v: Number((rec.scores || {})[a.key]) || 0 })).sort((x, y) => y.v - x.v);
    const a1 = BREAKDOWN_ADVICE[ranked[0].key];
    return a1 ? a1.full : '按四维评估结果推进整改。';
  }

  function toggleAdopt(rec) {
    if (!rec) return;
    const c = collabOf(rec.orderNo);
    if (c.adopted) {
      delete c.adopted;
    } else {
      const d = new Date();
      const p = (x) => String(x).padStart(2, '0');
      c.adopted = {
        ticketId: 'TICKET-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + Math.random().toString(36).slice(2, 6).toUpperCase(),
        at: d.toISOString(),
        total: rec.total,
        advice: adviceFor(rec)
      };
    }
    saveCollab();
    renderLedger();
    U.toast(c.adopted ? '已采纳建议并生成工单 ' + c.adopted.ticketId : '已撤销采纳', c.adopted ? 'ok' : 'info');
  }

  function toggleReview(rec) {
    if (!rec) return;
    const c = collabOf(rec.orderNo);
    if (c.reviewed) delete c.reviewed;
    else c.reviewed = { at: new Date().toISOString() };
    saveCollab();
    renderLedger();
    U.toast(c.reviewed ? '已标记人工复核（' + U.fmt.dateTime(c.reviewed.at) + '）' : '已撤销复核标记', c.reviewed ? 'ok' : 'info');
  }

  /* ---------------- 处置记录（第五优先级，localStorage 持久化） ---------------- */
  const DISPATCH_KEY = 'rb_dispatch_v1';
  let dispatchRecords = [];
  try {
    const rawD = localStorage.getItem(DISPATCH_KEY);
    dispatchRecords = rawD ? JSON.parse(rawD) : [];
  } catch (e) { dispatchRecords = []; }
  if (!Array.isArray(dispatchRecords)) dispatchRecords = [];

  function saveDispatch() {
    try { localStorage.setItem(DISPATCH_KEY, JSON.stringify(dispatchRecords.slice(-200))); } catch (e) { /* 隐私模式忽略 */ }
  }
  function stampNow() {
    const d = new Date();
    const p = (x) => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  const SHORT_ADVICE = { docs: '暂缓出运', fx: '锁定汇率', logistics: '评估替代航线', policy: '核对政策合规' };
  function shortAdvice(rec) {
    const ranked = S.AGENTS.map((a) => ({ key: a.key, v: Number((rec.scores || {})[a.key]) || 0 })).sort((x, y) => y.v - x.v);
    return SHORT_ADVICE[ranked[0].key] || '按建议推进整改';
  }
  function addDispatch(orderNo, text) {
    dispatchRecords.push({ orderNo: orderNo, at: stampNow(), text: text });
    saveDispatch();
    renderRecords();
  }
  function renderRecords() {
    const host = U.$('#orderRecords');
    const cnt = U.$('#orderRecordCount');
    if (cnt) cnt.textContent = dispatchRecords.length + ' 条';
    if (!host) return;
    if (!dispatchRecords.length) {
      host.innerHTML = '<div class="empty-mini">采纳建议后，这里生成带时间戳的处置记录。</div>';
      return;
    }
    host.innerHTML = dispatchRecords.slice().reverse().map((x) =>
      '<div class="record-line"><span class="rec-time">[' + U.escape(x.at) + ']</span>' +
      '<span class="rec-no">' + U.escape(x.orderNo) + '</span>' +
      '<span class="rec-text">' + U.escape(x.text) + '</span></div>').join('');
  }
  function currentRec() {
    if (!lastScan || !lastScan.order) return null;
    return RB.orderStore.findByNo(lastScan.order.orderNo) || null;
  }
  function updateCollabPanel(scan) {
    const panel = U.$('#orderCollab');
    if (!panel) return;
    const rec = scan && scan.order ? (RB.orderStore.findByNo(scan.order.orderNo) || null) : null;
    if (!rec || Number(rec.total) < 70) { panel.hidden = true; return; }
    panel.hidden = false;
    const c = collabOf(rec.orderNo);
    const st = U.$('#orderHumanStatus');
    if (st) st.textContent = c.reviewed ? '人工介入中' : (c.adopted ? '已采纳 · 待人工决策' : '待处置');
    const adopt = U.$('#orderAdoptBtn');
    if (adopt) adopt.textContent = c.adopted ? '撤销采纳' : '采纳建议·生成工单';
    const review = U.$('#orderReviewBtn');
    if (review) review.textContent = c.reviewed ? '撤销复核' : '人工复核·标记为已评估';
  }
  function adoptCurrent() {
    const rec = currentRec();
    if (!rec) return;
    const before = !!collabOf(rec.orderNo).adopted;
    toggleAdopt(rec);
    addDispatch(rec.orderNo, before ? '已撤销采纳' : '已采纳建议，' + shortAdvice(rec));
    updateCollabPanel(lastScan);
  }
  function reviewCurrent() {
    const rec = currentRec();
    if (!rec) return;
    const before = !!collabOf(rec.orderNo).reviewed;
    toggleReview(rec);
    if (!before) addDispatch(rec.orderNo, '人工复核：状态更新为「人工介入中」');
    updateCollabPanel(lastScan);
  }

  /* ---------------- 导出 Markdown 报告（第六优先级，原生 Blob，无第三方库） ---------------- */
  function exportOrderMarkdown(rec) {
    if (!rec) return;
    const lv = S.level(rec.total);
    const conf = rec.confidence || { docs: 1, fx: 1, logistics: 1, policy: 1 };
    const eff = S.effectiveWeights(conf);
    const sc = rec.scores || {};
    const rows = S.AGENTS.map((a) => {
      const s = sc[a.key] == null ? '—' : sc[a.key];
      const w = Math.round((eff[a.key] || 0) * 100);
      const c = sc[a.key] == null ? 0 : Math.round(sc[a.key] * (eff[a.key] || 0) * 10) / 10;
      return '| ' + a.short + ' | ' + s + ' | ' + w + '% | ' + c + ' |';
    }).join('\n');
    const advice = ['docs', 'fx', 'logistics', 'policy'].map((k, i) =>
      (i + 1) + '. ' + (BREAKDOWN_ADVICE[k] ? BREAKDOWN_ADVICE[k].full : ''));
    const md = '# RiskBridge 风险评估报告\n\n' +
      '订单号：' + rec.orderNo + '    生成时间：' + stampNow() + '\n\n' +
      '综合风险：' + rec.total + ' 分（' + lv.name + '）\n\n' +
      '---\n\n' +
      '## 四维明细\n\n' +
      '| 维度 | 风险分 | 权重 | 加权贡献 |\n' +
      '| --- | --- | --- | --- |\n' + rows + '\n\n' +
      '## 处置建议\n\n' + advice.join('\n') + '\n\n' +
      '数据源：RiskBridge 内置演示数据集\n\n' +
      'Zero-Dependency · v1.3\n';
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'RiskBridge-' + rec.orderNo + '-报告.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    U.toast('已导出 Markdown 报告', 'ok');
  }

  function openTicketModal(orderNo) {
    const c = collab[String(orderNo || '').toUpperCase()];
    if (!c || !c.adopted) return;
    const old = U.$('#ticketModal');
    if (old) old.remove();
    const m = document.createElement('div');
    m.className = 'modal-backdrop';
    m.id = 'ticketModal';
    m.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="ticketTitle">' +
      '<header class="modal-head"><div><h2 id="ticketTitle">工单详情</h2><p>' + U.escape(orderNo) + ' · 已采纳</p></div>' +
      '<button class="icon-btn" data-ticket-close aria-label="关闭工单"><span aria-hidden="true">✕</span></button></header>' +
      '<div class="modal-body"><div class="ticket-grid">' +
      '<div><span>工单号</span><strong>' + U.escape(c.adopted.ticketId) + '</strong></div>' +
      '<div><span>订单号</span><strong>' + U.escape(orderNo) + '</strong></div>' +
      '<div><span>风险分</span><strong>' + U.escape(String(c.adopted.total)) + '</strong></div>' +
      '<div><span>状态</span><strong>已采纳</strong></div>' +
      '<div><span>生成时间</span><strong>' + U.fmt.dateTime(c.adopted.at) + '</strong></div>' +
      '</div><p class="ticket-advice">处置建议摘要：' + U.escape(c.adopted.advice) + '</p></div>' +
      '<footer class="modal-foot"><span>工单保存在本机浏览器，刷新不丢失</span><button class="btn btn-primary" data-ticket-close>关闭</button></footer></div>';
    document.body.appendChild(m);
    m.querySelectorAll('[data-ticket-close]').forEach((b) => b.addEventListener('click', () => m.remove()));
    m.addEventListener('click', (e) => { if (e.target === m) m.remove(); });
  }

  /* 一键导出风险报告（Blob，纯前端） */
  function exportLedgerReport() {
    const list = filteredLedger();
    if (!list.length) { U.toast('当前筛选结果为空，无法导出报告', 'warn'); return; }
    const n = list.length;
    const sum = list.reduce((a, r) => a + (Number(r.total) || 0), 0);
    const avg = Math.round(sum / n);
    const cnt = { high: 0, mid: 0, low: 0 };
    list.forEach((r) => { const k = S.level(r.total).key; if (cnt[k] != null) cnt[k]++; });
    const now = new Date();
    const p = (x) => String(x).padStart(2, '0');
    const stamp = now.getFullYear() + p(now.getMonth() + 1) + p(now.getDate());
    const filters = [
      '搜索：' + (ledgerState.q || '全部'),
      '国家：' + (ledgerState.country || '全部'),
      '评级：' + (ledgerState.level ? ({ high: '高风险', mid: '中风险', low: '低风险' }[ledgerState.level] || ledgerState.level) : '全部'),
      '排序：' + ({ latest: '最新优先', high: '风险从高到低', low: '风险从低到高' }[ledgerState.sort] || ledgerState.sort)
    ].join(' · ');
    const rows = list.map((r) => {
      const lv = S.level(r.total);
      const c = collab[String(r.orderNo || '').toUpperCase()] || {};
      const status = [c.adopted ? '已采纳(' + c.adopted.ticketId + ')' : '', c.reviewed ? '已复核' : ''].filter(Boolean).join(' / ') || '—';
      return '<tr><td>' + U.escape(r.orderNo) + '</td><td>' + U.escape(r.buyerCountry) + '</td><td>' +
        U.escape(r.category) + '</td><td>' + (r.total == null ? '—' : r.total) + '</td><td>' + lv.name + '</td><td>' +
        U.escape(status) + '</td></tr>';
    }).join('');
    const html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>RiskBridge 订单风险台账报告</title>' +
      '<style>' + LEDGER_REPORT_CSS + '</style></head><body>' +
      '<h1>RiskBridge 订单风险台账报告 <small>v1.3</small></h1>' +
      '<p class="meta">导出时间：' + now.toLocaleString('zh-CN', { hour12: false }) + ' · 筛选条件：' + U.escape(filters) + '</p>' +
      '<div class="stats"><span><b>' + n + '</b>订单总数</span><span><b>' + avg + '</b>平均分</span>' +
      '<span><b>' + cnt.high + '</b>高风险</span><span><b>' + cnt.mid + '</b>中风险</span><span><b>' + cnt.low + '</b>低风险</span></div>' +
      '<table><thead><tr><th>订单号</th><th>国家</th><th>品类</th><th>综合分</th><th>评级</th><th>复核/采纳状态</th></tr></thead><tbody>' +
      rows + '</tbody></table>' +
      '<h2>数据口径说明</h2><ul>' +
      '<li>版本 v1.3；内置演示数据集，快照时间 2026-12-02 09:30。</li>' +
      '<li>分数 0–100，越高风险越高；评级阈值：≥65 高风险 / 40–64 中风险 / &lt;40 低风险（单据维例外：合规分 &lt;40 计入高风险单据）。</li>' +
      '<li>综合分 = Σ（风险分 × 有效权重）；四维基准权重：单据 25%、汇率 30%、物流 25%、政策 20%。</li>' +
      '<li>台账口径：12 单（去重订单号）/ 27 条扫描记录（含历史版本 v1–v5，默认展示每单最新版本），平均综合风险 35 分，高 3 / 中 2 / 低 7；四维 36 / 38 / 40 / 23，加权 35.00。</li>' +
      '<li>本报告由浏览器本地生成，零依赖、无网络请求。</li></ul>' +
      '</body></html>';
    download('riskbridge-ledger-report-' + stamp + '.html', html, 'text/html;charset=utf-8');
    U.toast('风险报告已导出（' + n + ' 单）', 'ok');
  }

  function renderLedger() {
    const host = U.$('#orderLedger');
    const count = U.$('#orderLedgerCount');
    if (!host) return;
    const all = RB.orderStore.list();
    const latest = RB.orderStore.latestByOrder();
    const list = filteredLedger();
    if (count) count.textContent = list.length + ' 单 · 共 ' + latest.length + ' 单 / ' + all.length + ' 条记录';

    if (!latest.length) {
      host.innerHTML = '<div class="empty-mini">暂无订单记录。完成首次扫描后，订单会自动写入风险台账。</div>';
      return;
    }
    if (!list.length) {
      host.innerHTML = '<div class="empty-mini">没有匹配的台账记录，试试调整搜索关键词或筛选条件。</div>';
      return;
    }

    host.innerHTML =
      '<div class="ledger-wrap"><table class="ledger-table"><thead><tr>' +
      '<th>扫描时间</th><th>订单号</th><th>版本</th><th>国家 / 品类</th><th>金额</th>' +
      '<th>单据</th><th>汇率</th><th>物流</th><th>政策</th><th>综合分</th><th>评级</th><th>协同</th><th>操作</th>' +
      '</tr></thead><tbody>' +
      list.map((r) => {
        const lv = S.level(r.total);
const sc = r.scores || {};
        const c = collabOf(r.orderNo);
        const tags = [];
        if (c.adopted) {
          tags.push('<button class="chip chip--ok tag-btn" data-ticket="' + U.escape(r.orderNo) + '" title="工单 ' +
            U.escape(c.adopted.ticketId) + ' · ' + U.fmt.dateTime(c.adopted.at) + '">已采纳</button>');
        }
        if (c.reviewed) {
          tags.push('<span class="chip chip--soft" title="复核时间 ' + U.fmt.dateTime(c.reviewed.at) + '">已复核</span>');
        }
        const statusCell = tags.length ? tags.join(' ') : '<span class="muted">—</span>';
        const eligible = Number(r.total) >= 70;
        const collabBtns = eligible
          ? '<button class="link-btn" data-collab-adopt="' + U.escape(r.orderNo) + '">' +
              (c.adopted ? '撤销采纳' : '采纳建议·生成工单') + '</button>' +
            '<button class="link-btn" data-collab-review="' + U.escape(r.orderNo) + '">' +
              (c.reviewed ? '撤销复核' : '人工复核·标记已评估') + '</button>'
          : '';
        return '<tr>' +
          '<td class="nowrap">' + U.fmt.dateTime(r.scannedAt) + '</td>' +
          '<td><strong>' + U.escape(r.orderNo) + '</strong></td>' +
          '<td><span class="chip chip--soft">' + U.escape(r.version || 'v1') + '</span></td>' +
          '<td>' + U.escape(r.buyerCountry) + ' · ' + U.escape(r.category) + '</td>' +
          '<td class="nowrap">' + U.escape(r.currency) + ' ' + U.fmt.num(r.amount, 0) + '</td>' +
          '<td>' + (sc.docs == null ? '—' : sc.docs) + '</td>' +
          '<td>' + (sc.fx == null ? '—' : sc.fx) + '</td>' +
          '<td>' + (sc.logistics == null ? '—' : sc.logistics) + '</td>' +
          '<td>' + (sc.policy == null ? '—' : sc.policy) + '</td>' +
          '<td><strong style="color:' + lv.color + '">' + (r.total == null ? '—' : r.total) + '</strong></td>' +
          '<td><span class="chip ' + lv.cls + '">' + lv.name.replace('风险', '') + '</span></td>' +
          '<td class="nowrap">' + statusCell + '</td>' +
          '<td class="nowrap">' +
          '<button class="link-btn" data-view-order="' + U.escape(r.id) + '">查看</button>' +
          '<button class="link-btn" data-export-md="' + U.escape(r.id) + '">↧ 导出</button>' +
          '<button class="link-btn" data-score-breakdown="' + U.escape(r.id) + '">查看评分构成</button>' +
          collabBtns +
          '<button class="link-btn" data-rescan-order="' + U.escape(r.id) + '">重新扫描</button>' +
          '<button class="link-btn" data-history-order="' + U.escape(r.orderNo) + '">历史</button>' +
          '<button class="link-btn oa-del" data-del-order="' + U.escape(r.id) + '">删除</button>' +
          '</td></tr>';
      }).join('') +
      '</tbody></table></div>' +
      '<div id="orderHistory"></div>';
  }

  function renderHistory(no) {
    const host = U.$('#orderHistory');
    if (!host) return;
    if (!no) { host.innerHTML = ''; return; }
    const list = RB.orderStore.historyOf(no);
    host.innerHTML = '<div class="history-panel"><div class="history-head">' +
      U.escape(no) + ' · 历史版本（' + list.length + ' 条）</div><div class="history-list">' +
      list.map((r) => {
        const lv = S.level(r.total);
        return '<span class="history-item"><span class="chip chip--soft">' + U.escape(r.version || 'v1') +
          '</span><b style="color:' + lv.color + '">' + (r.total == null ? '—' : r.total) + '</b>' +
          '<span class="history-time">' + U.fmt.dateTime(r.scannedAt) + '</span>' +
          '<button class="link-btn" data-view-order="' + U.escape(r.id) + '">查看</button></span>';
      }).join('') + '</div></div>';
  }

  /* 总览页紧凑台账 */
  function renderMini() {
    const host = U.$('#orderLedgerMini');
    const total = U.$('#orderLedgerTotal');
    if (!host) return;
    const list = RB.orderStore.latestByOrder();
    if (total) total.textContent = list.length + ' 单';

    if (!list.length) {
      host.innerHTML = '<div class="empty-mini">暂无扫描记录。点击右上角「新建订单扫描」完成第一单，台账会自动写入。</div>';
      return;
    }

    host.innerHTML = '<div class="ledger-mini">' + list.slice(0, 5).map((r) => {
      const lv = S.level(r.total);
      return '<div class="ledger-mini-row" data-mini-order="' + U.escape(r.id) + '" title="点击查看该订单">' +
        '<span class="lm-time">' + U.fmt.dateTime(r.scannedAt) + '</span>' +
        '<span class="lm-no">' + U.escape(r.orderNo) + '</span>' +
        '<span class="lm-meta">' + U.escape(r.buyerCountry) + ' · ' + U.escape(r.category) + '</span>' +
        '<span class="lm-amount">' + U.escape(r.currency) + ' ' + U.fmt.num(r.amount, 0) + '</span>' +
        '<span class="lm-score" style="color:' + lv.color + '">' + (r.total == null ? '—' : r.total) + '</span>' +
        '<span class="lm-level"><span class="chip ' + lv.cls + '">' + lv.name.replace('风险', '') + '</span></span>' +
        '</div>';
    }).join('') + '</div>';
  }

  /* ---------------- 国家 × 品类热力图 ---------------- */
  function heatColor(score) {
    const s = Math.max(0, Math.min(100, score));
    if (s >= 65) return 'rgba(201,59,59,' + (0.16 + s / 100 * 0.5) + ')';
    if (s >= 40) return 'rgba(184,128,10,' + (0.12 + s / 100 * 0.38) + ')';
    return 'rgba(25,145,95,' + (0.1 + s / 100 * 0.3) + ')';
  }

  function renderHeatmap() {
    const host = U.$('#riskHeatmap');
    if (!host) return;
    const list = RB.orderStore.latestByOrder();
    if (!list.length) {
      host.innerHTML = '<div class="empty-mini">暂无台账数据，完成扫描后自动生成热力图。</div>';
      return;
    }
    const countries = [];
    const cats = [];
    list.forEach((r) => {
      if (countries.indexOf(r.buyerCountry) < 0) countries.push(r.buyerCountry);
      if (cats.indexOf(r.category) < 0) cats.push(r.category);
    });
    const cell = {};
    list.forEach((r) => {
      const k = r.buyerCountry + '|' + r.category;
      if (!cell[k]) cell[k] = { sum: 0, n: 0 };
      cell[k].sum += Number(r.total) || 0;
      cell[k].n += 1;
    });

    let html = '<div class="heat-wrap"><table class="heat-table"><thead><tr><th>国家 / 品类</th>';
    cats.forEach((c) => { html += '<th>' + U.escape(c) + '</th>'; });
    html += '</tr></thead><tbody>';
    countries.forEach((co) => {
      html += '<tr><th>' + U.escape(co) + '</th>';
      cats.forEach((ca) => {
        const b = cell[co + '|' + ca];
        if (!b) { html += '<td class="heat-empty">—</td>'; return; }
        const avg = Math.round(b.sum / b.n);
        html += '<td class="heat-cell" data-heat-country="' + U.escape(co) + '" data-heat-cat="' + U.escape(ca) + '" style="background:' + heatColor(avg) + '" title="' +
          U.escape(co) + ' · ' + U.escape(ca) + ' · 平均 ' + avg + ' 分（' + b.n + ' 单），点击联动台账">' +
          '<b>' + avg + '</b><small>' + b.n + ' 单</small></td>';
      });
      html += '</tr>';
    });
    html += '</tbody></table></div>' +
      '<div class="heat-legend"><span class="heat-dot" style="background:rgba(25,145,95,.4)"></span>低风险 &lt;40' +
      '<span class="heat-dot" style="background:rgba(184,128,10,.45)"></span>中风险 40–64' +
      '<span class="heat-dot" style="background:rgba(201,59,59,.55)"></span>高风险 ≥65</div>';
    host.innerHTML = html;
  }

  /* ---------------- 扫描主流程 ---------------- */
  let logEntries = [];
  function nowClock() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function pushLog(scope, text) { logEntries.push({ t: nowClock(), scope: scope, text: text }); }
  function renderAgentLog(final) {
    const body = U.$('#agentLogBody');
    const cnt = U.$('#agentLogCount');
    const det = U.$('#agentLog');
    if (cnt) cnt.textContent = logEntries.length + ' 条';
    if (body) {
      if (!logEntries.length) {
        body.innerHTML = '<div class="empty-mini">完成一次扫描后，这里展示四个子智能体的调度与命中规则过程。</div>';
      } else {
        body.innerHTML = logEntries.map((e) =>
          '<div class="log-line"><span class="log-t">【' + e.t + '】</span>' +
          '<span class="log-s">' + U.escape(e.scope) + '</span>' +
          '<span class="log-x">' + U.escape(e.text) + '</span></div>').join('');
      }
    }
    if (final && det && logEntries.length) det.open = true;
  }
  function resetAgentLog() {
    logEntries = [];
    renderAgentLog();
    const det = U.$('#agentLog');
    if (det) det.open = false;
  }

  async function runScan() {
    if (busy) return;
    const order = readForm();
    if (!order.orderNo) { U.toast('请填写订单号后再扫描', 'warn'); return; }
    if (!order.amount || order.amount <= 0) { U.toast('请填写有效的订单金额', 'warn'); return; }

    busy = true;
    const btn = U.$('#orderScanBtn');
    if (btn) { btn.disabled = true; btn.textContent = '扫描中…'; }
    setExportEnabled(false);
    renderAgentCards();
    markRunning();
    renderScore(null);
    renderTimeline('receive');
    resetAgentLog();
        updateCollabPanel(null);
    pushLog('调度', '接收订单 ' + order.orderNo + '，启动四智能体并行扫描');
    pushLog('调度', '单据核验 / 汇率风险 / 物流风险 / 政策合规 Agent 已启用');
    renderAgentLog();
    setTimeout(() => renderTimeline('analyze'), 160);
    const val = U.$('#orderScoreVal');
    if (val) val.textContent = '…';
    const detail = U.$('#agentDetail');
    if (detail) detail.innerHTML = '<div class="empty-mini">四个智能体正在并行计算：单据规则、汇率敞口、目的国通关、政策合规。</div>';
    const acts = U.$('#orderActions');
    if (acts) acts.innerHTML = '<div class="empty-mini">正在汇总处置方案…</div>';

    const done = [];
    try {
      const scan = await RB.orchestrator.scan(order, (r) => {
        done.push(r);
        markDone(r);
        renderTimeline('analyze', { results: done.slice() });
        const first = (r.findings || [])[0];
        pushLog(r.name, '命中 ' + ((r.findings || []).length) + ' 条规则 · 子分 ' + r.score +
          (first ? ' · 首要：' + first.title : ''));
        renderAgentLog();
      });
      lastScan = scan;
      renderScore(scan);
      renderDetail(scan);
      renderActions(scan);
      renderTimeline('done', scan);
      pushLog('汇总', '四智能体完成，综合风险 ' + scan.total + ' 分（' + scan.level.name + '），已写入台账');
      renderAgentLog(true);
      setExportEnabled(true, scan);

      const record = RB.orchestrator.save(scan);
      renderLedger();
      syncDashboard(scan, record);
      updateCollabPanel(scan);

      U.toast('订单 ' + order.orderNo + ' 综合风险 ' + scan.total + ' 分（' + scan.level.name + '），已写入台账 ' +
        (record ? record.version : ''), scan.level.key === 'high' ? 'warn' : 'ok', '多智能体扫描完成');
    } catch (err) {
      pushLog('调度', '扫描失败：' + (err && err.message ? err.message : err));
      renderAgentLog(true);
      U.toast('扫描失败：' + (err && err.message ? err.message : err), 'err');
    } finally {
      busy = false;
      if (btn) { btn.disabled = false; btn.textContent = '开始多智能体扫描'; }
    }
  }

  function syncDashboard(scan, record) {
    const top = (scan.results || []).slice().sort((a, b) => b.score - a.score)[0];
    if (RB.store) {
      RB.store.record({
        module: top ? top.key : 'docs',
        level: scan.level.key,
        title: '多智能体扫描 ' + scan.order.orderNo + '：综合 ' + scan.total + ' 分',
        desc: (top ? top.name + ' 风险最高（' + top.score + ' 分）；' : '') +
          (scan.actions[0] ? '首要处置：' + scan.actions[0].title : ''),
        key: 'order|' + scan.order.orderNo + '|' + U.fmt.date(new Date())
      });
      RB.store.setNote('exposure', '最新订单 ' + scan.order.orderNo + ' 综合 ' + scan.total + ' 分');
    }
    if (record) U.toast('已写入订单风险台账（' + record.version + '）', 'info', '台账已更新');
  }

  /* ---------------- 台账操作 ---------------- */
  function loadRecord(id) {
    const rec = RB.orderStore.findById(id);
    if (!rec) return;
    const scan = RB.orchestrator.fromRecord(rec);
    lastScan = scan;
    applyOrder(scan.order);
    renderScore(scan);
    renderDetail(scan);
    renderActions(scan);
    renderTimeline('done', scan);
    setExportEnabled(true, scan);
    updateCollabPanel(scan);
    U.$$('#agentGrid .agent-card').forEach((card) => {
      const key = card.getAttribute('data-agent');
      const score = rec.scores[key];
      const lv = S.level(score);
      card.className = 'agent-card is-done';
      const sc = card.querySelector('.agent-score');
      if (sc) { sc.textContent = score == null ? '—' : score; sc.style.color = lv.color; }
      const st = card.querySelector('.agent-state');
      if (st) st.textContent = lv.name + ' · 已完成';
      const bar = card.querySelector('.agent-bar span');
      if (bar) { bar.style.width = '100%'; bar.style.background = lv.color; }
      const msg = card.querySelector('.agent-msg');
      if (msg) msg.textContent = '来自台账记录 ' + U.fmt.dateTime(rec.scannedAt);
    });
    U.toast('已载入台账记录（' + (rec.version || 'v1') + '），可直接导出报告或重新扫描', 'info');
  }

  async function rescanRecord(id) {
    const rec = RB.orderStore.findById(id);
    if (!rec) return;
    const order = RB.orchestrator.fromRecord(rec).order;
    applyOrder(order);
    await runScan();
  }

  /* ---------------- 批量导入与扫描 ---------------- */
  function splitLine(line) {
    return line.split(line.indexOf('\t') >= 0 ? '\t' : ',').map((s) => s.trim().replace(/^"|"$/g, ''));
  }

  function parseDelimited(text) {
    const lines = String(text || '').trim().split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return [];
    const head = splitLine(lines[0]).map((h) => h.toLowerCase());
    const idx = {};
    Object.keys(HEAD_MAP).forEach((key) => {
      idx[key] = head.findIndex((h) => HEAD_MAP[key].some((k) => h.indexOf(k) >= 0));
    });
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const cells = splitLine(lines[i]);
      if (!cells.length) continue;
      const get = (key) => (idx[key] >= 0 ? cells[idx[key]] : '') || '';
      const row = {
        orderNo: get('orderNo'),
        buyerCountry: get('buyerCountry') || '德国',
        category: get('category') || '消费电子',
        amount: Number(get('amount')) || 0,
        currency: get('currency') || 'USD',
        incoterm: get('incoterm') || 'FOB',
        payment: get('payment') || 'T/T',
        paymentDays: Number(get('paymentDays')) || 30,
        etaDays: Number(get('etaDays')) || 30
      };
      if (row.orderNo && row.amount > 0) rows.push(row);
    }
    return rows;
  }

  function download(name, content, type) {
    const blob = new Blob([content], { type: type || 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1200);
  }

  function batchTemplate() {
    const csv = '\ufeff订单号,买家国家,产品品类,金额,币种,贸易术语,结算方式,账期,交期\n' +
      'PO-2026-2001,德国,消费电子,52000,USD,CIF,T/T,30,35\n' +
      'PO-2026-2002,美国,家居用品,86000,USD,FOB,T/T,45,28\n' +
      'PO-2026-2003,荷兰,光伏组件,210000,EUR,CIF,L/C,60,42\n';
    download('riskbridge-batch-template.csv', csv);
    U.toast('批量导入模板已下载', 'ok');
  }

  function importBatch(text) {
    batchRows = parseDelimited(text);
    U.toast(batchRows.length ? '已解析 ' + batchRows.length + ' 条订单，可开始批量扫描' : '未解析到有效订单，请检查表头与数据',
      batchRows.length ? 'ok' : 'warn');
    const tip = U.$('#batchProgressText');
    if (tip) tip.textContent = batchRows.length ? '待扫描 ' + batchRows.length + ' 单' : '';
  }

  function setBatchProgress(done, total) {
    const bar = U.$('#batchProgress');
    const span = bar && bar.querySelector('span');
    const tip = U.$('#batchProgressText');
    if (bar) bar.hidden = total === 0;
    if (span) span.style.width = total ? Math.round(done / total * 100) + '%' : '0%';
    if (tip) tip.textContent = total ? '进度 ' + done + ' / ' + total : '';
  }

  function renderBatchSummary(results) {
    const host = U.$('#batchSummary');
    if (!host) return;
    if (!results.length) { host.innerHTML = ''; return; }
    const avg = Math.round(results.reduce((a, r) => a + r.total, 0) / results.length);
    const high = results.filter((r) => r.total >= 65).length;
    const max = results.slice().sort((a, b) => b.total - a.total)[0];
    host.innerHTML = '<div class="batch-stats">' +
      '<span><b>' + results.length + '</b>单</span>' +
      '<span><b>' + avg + '</b>平均分</span>' +
      '<span><b>' + high + '</b>高风险</span>' +
      '<span><b>' + max.total + '</b>最高风险</span></div>';
  }

  function renderBatchTop(results) {
    const host = U.$('#batchTop');
    if (!host) return;
    if (!results.length) { host.innerHTML = ''; return; }
    const top = results.slice().sort((a, b) => b.total - a.total).slice(0, 10);
    host.innerHTML = '<div class="batch-top-head">Top 10 高风险订单</div>' +
      '<div class="ledger-wrap"><table class="ledger-table"><thead><tr>' +
      '<th>订单号</th><th>国家</th><th>品类</th><th>综合分</th><th>评级</th></tr></thead><tbody>' +
      top.map((r) => {
        const lv = S.level(r.total);
        return '<tr><td><strong>' + U.escape(r.order.orderNo) + '</strong></td>' +
          '<td>' + U.escape(r.order.buyerCountry) + '</td>' +
          '<td>' + U.escape(r.order.category) + '</td>' +
          '<td><strong style="color:' + lv.color + '">' + r.total + '</strong></td>' +
          '<td><span class="chip ' + lv.cls + '">' + lv.name.replace('风险', '') + '</span></td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function batchExportCSV() {
    if (!batchResults.length) { U.toast('请先完成批量扫描', 'warn'); return; }
    const head = ['订单号', '国家', '品类', '金额', '币种', '单据', '汇率', '物流', '政策', '综合分', '评级', '置信度'];
    const lines = [head.join(',')].concat(batchResults.map((r) => {
      const c = r.confidence || {};
      const conf = Math.round(((c.docs + c.fx + c.logistics + c.policy) / 4) * 100);
      return [r.order.orderNo, r.order.buyerCountry, r.order.category, r.order.amount, r.order.currency,
        r.scores.docs, r.scores.fx, r.scores.logistics, r.scores.policy, r.total, r.level.name, conf + '%']
        .map((x) => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"').join(',');
    }));
    download('riskbridge-batch-results.csv', '\ufeff' + lines.join('\n'));
    U.toast('批量结果 CSV 已导出', 'ok');
  }

  async function runBatch() {
    if (batchRunning) return;
    if (!batchRows.length) { U.toast('请先上传或粘贴批量订单', 'warn'); return; }
    batchRunning = true;
    batchCancel = false;
    batchResults = [];
    const scanBtn = U.$('#batchScan');
    const cancelBtn = U.$('#batchCancel');
    const expBtn = U.$('#batchExport');
    if (scanBtn) scanBtn.disabled = true;
    if (cancelBtn) cancelBtn.disabled = false;
    if (expBtn) expBtn.disabled = true;

    const total = batchRows.length;
    setBatchProgress(0, total);
    for (let i = 0; i < total; i++) {
      if (batchCancel) break;
      try {
        const scan = await RB.orchestrator.scan(batchRows[i]);
        RB.orchestrator.save(scan);
        batchResults.push(scan);
      } catch (e) { /* 单条失败继续 */ }
      setBatchProgress(i + 1, total);
      await new Promise((r) => setTimeout(r, 90));
    }

    renderBatchSummary(batchResults);
    renderBatchTop(batchResults);
    renderHeatmap();
    renderLedger();
    renderMini();
    setBatchProgress(batchResults.length, total);
    if (expBtn) expBtn.disabled = !batchResults.length;
    if (scanBtn) scanBtn.disabled = false;
    if (cancelBtn) cancelBtn.disabled = true;
    batchRunning = false;
    U.toast((batchCancel ? '批量扫描已取消，' : '批量扫描完成，') + '已写入 ' + batchResults.length + ' 单台账',
      batchCancel ? 'warn' : 'ok', '批量扫描');
  }

  /* ---------------- 初始化 ---------------- */
  const ORDER_STEPS = ['订单信息', '贸易结算', '单据与扫描'];
  const STEP_MAP = {
    orderNo: 1, orderCountry: 1, orderCategory: 1, orderAmount: 1, orderCurrency: 1,
    orderIncoterm: 2, orderPayment: 2, orderPaymentDays: 2, orderEtaDays: 2, orderDocText: 3
  };
  let orderStep = 1;

  function setOrderStep(n) {
    orderStep = Math.max(1, Math.min(3, n));
    U.$$('#orderForm .field[data-step]').forEach((f) => {
      f.classList.toggle('is-step-active', Number(f.getAttribute('data-step')) === orderStep);
    });
    U.$$('#orderSteps [data-step-btn]').forEach((b) => {
      b.classList.toggle('is-active', Number(b.getAttribute('data-step-btn')) === orderStep);
    });
    const prev = U.$('#stepPrev');
    if (prev) prev.disabled = orderStep === 1;
    const next = U.$('#stepNext');
    if (next) next.textContent = orderStep >= 3 ? '完成' : '下一步';
  }

  function initOrderSteps() {
    const host = U.$('#orderSteps');
    const form = U.$('#orderForm');
    if (!host || !form) return;
    Object.keys(STEP_MAP).forEach((id) => {
      const el = U.$('#' + id);
      if (!el) return;
      const field = el.closest('.field');
      if (field) field.setAttribute('data-step', STEP_MAP[id]);
    });
    host.innerHTML = ORDER_STEPS.map((s, i) =>
      '<button class="step-btn" type="button" data-step-btn="' + (i + 1) + '">' + (i + 1) + '. ' + s + '</button>').join('') +
      '<span class="step-nav"><button class="step-btn" type="button" id="stepPrev">上一步</button>' +
      '<button class="step-btn" type="button" id="stepNext">下一步</button></span>';
    host.addEventListener('click', (e) => {
      const b = e.target.closest('[data-step-btn]');
      if (b) { setOrderStep(Number(b.getAttribute('data-step-btn'))); return; }
      if (e.target.closest('#stepPrev')) setOrderStep(orderStep - 1);
      else if (e.target.closest('#stepNext')) {
        if (orderStep >= 3) { const s = U.$('#orderScanBtn'); if (s) s.focus(); setOrderStep(1);
        resetAgentLog();
        updateCollabPanel(null); }
        else setOrderStep(orderStep + 1);
      }
    });
    setOrderStep(1);
        resetAgentLog();
        updateCollabPanel(null);
  }

  WB.init = function () {
    if (!U.$('#view-order')) return;

    fillSelects();
    applyOrder(S.blankOrder());
    renderAgentCards();
    renderScore(null);
    renderDetail(null);
    renderActions(null);
    renderTimeline('idle');
    renderLedger();
    renderMini();
    renderHeatmap();
    initOrderSteps();
    renderRecords();

    const sample = U.$('#orderSampleBtn');
    if (sample) {
      sample.addEventListener('click', () => {
        applyOrder(S.sampleOrder());
        lastScan = null;
        setExportEnabled(false);
        renderScore(null);
        renderDetail(null);
        renderActions(null);
        renderAgentCards();
        renderTimeline('idle');
        setOrderStep(1);
        resetAgentLog();
        updateCollabPanel(null);
        U.toast('已载入示例订单与商业发票文本，可直接扫描', 'ok');
      });
    }

    const clear = U.$('#orderClearBtn');
    if (clear) {
      clear.addEventListener('click', () => {
        applyOrder(S.blankOrder());
        lastScan = null;
        setExportEnabled(false);
        renderScore(null);
        renderDetail(null);
        renderActions(null);
        renderAgentCards();
        renderTimeline('idle');
        setOrderStep(1);
        resetAgentLog();
        updateCollabPanel(null);
      });
    }

    const scanBtn = U.$('#orderScanBtn');
    if (scanBtn) scanBtn.addEventListener('click', runScan);
    const adoptBtn = U.$('#orderAdoptBtn');
    if (adoptBtn) adoptBtn.addEventListener('click', adoptCurrent);
    const reviewBtn = U.$('#orderReviewBtn');
    if (reviewBtn) reviewBtn.addEventListener('click', reviewCurrent);

    const exportBtn = U.$('#orderExportBtn');
    if (exportBtn) {
      exportBtn.addEventListener('click', () => {
        const data = reportData();
        if (!data) { U.toast('请先完成一次订单扫描', 'warn'); return; }
        RB.report.exportPDF(data);
      });
    }

    const exportHtmlBtn = U.$('#orderExportHtmlBtn');
    if (exportHtmlBtn) {
      exportHtmlBtn.addEventListener('click', () => {
        const data = reportData();
        if (!data) { U.toast('请先完成一次订单扫描', 'warn'); return; }
        RB.report.download(data);
      });
    }

    const shareBtn = U.$('#orderShareBtn');
    if (shareBtn) {
      shareBtn.addEventListener('click', () => {
        const data = reportData();
        if (!data) { U.toast('请先完成一次订单扫描', 'warn'); return; }
        RB.report.shareCard(data);
      });
    }

    const ledger = U.$('#orderLedger');
    if (ledger) {
      ledger.addEventListener('click', (e) => {
        const view = e.target.closest('[data-view-order]');
        if (view) { loadRecord(view.getAttribute('data-view-order')); return; }
        const sb = e.target.closest('[data-score-breakdown]');
        if (sb) { openScoreBreakdown(sb.getAttribute('data-score-breakdown')); return; }
        const adopt = e.target.closest('[data-collab-adopt]');
        if (adopt) { toggleAdopt(RB.orderStore.findByNo(adopt.getAttribute('data-collab-adopt'))); return; }
        const review = e.target.closest('[data-collab-review]');
        if (review) { toggleReview(RB.orderStore.findByNo(review.getAttribute('data-collab-review'))); return; }
        const ticket = e.target.closest('[data-ticket]');
        if (ticket) { openTicketModal(ticket.getAttribute('data-ticket')); return; }
        const exportMd = e.target.closest('[data-export-md]');
        if (exportMd) { exportOrderMarkdown(RB.orderStore.findById(exportMd.getAttribute('data-export-md'))); return; }
        const rescan = e.target.closest('[data-rescan-order]');
        if (rescan) { rescanRecord(rescan.getAttribute('data-rescan-order')); return; }
        const his = e.target.closest('[data-history-order]');
        if (his) { renderHistory(his.getAttribute('data-history-order')); return; }
        const del = e.target.closest('[data-del-order]');
        if (del) {
          if (RB.orderStore.remove(del.getAttribute('data-del-order'))) {
            renderLedger();
            renderMini();
            renderHeatmap();
            U.toast('已删除该订单台账记录', 'info');
          }
        }
      });
    }

    const ledgerTop = U.$('#orderLedgerTop');
    if (ledgerTop) ledgerTop.addEventListener('click', () => RB.app.go('order'));

    /* 台账搜索 / 筛选 / 排序 / 导出 */
    populateCountryFilter();
    const ledgerSearch = U.$('#ledgerSearch');
    if (ledgerSearch) {
      let timer = null;
      ledgerSearch.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => { ledgerState.q = ledgerSearch.value; renderLedger(); }, 180);
      });
    }
    const ledgerCountry = U.$('#ledgerCountry');
    if (ledgerCountry) ledgerCountry.addEventListener('change', () => { ledgerState.country = ledgerCountry.value; renderLedger(); });
    const ledgerLevel = U.$('#ledgerLevel');
    if (ledgerLevel) ledgerLevel.addEventListener('change', () => { ledgerState.level = ledgerLevel.value; renderLedger(); });
    const ledgerSort = U.$('#ledgerSort');
    if (ledgerSort) ledgerSort.addEventListener('change', () => { ledgerState.sort = ledgerSort.value; renderLedger(); });
    const ledgerExport = U.$('#ledgerExport');
    if (ledgerExport) ledgerExport.addEventListener('click', exportLedgerCSV);
    const ledgerReport = U.$('#ledgerReportBtn');
    if (ledgerReport) ledgerReport.addEventListener('click', exportLedgerReport);

    /* 热力图点击 → 联动台账筛选 */
    const heatmap = U.$('#riskHeatmap');
    if (heatmap) {
      heatmap.addEventListener('click', (e) => {
        const c = e.target.closest('[data-heat-country]');
        if (!c) return;
        ledgerState.country = c.getAttribute('data-heat-country');
        ledgerState.q = c.getAttribute('data-heat-cat');
        if (U.$('#ledgerCountry')) U.$('#ledgerCountry').value = ledgerState.country;
        if (U.$('#ledgerSearch')) U.$('#ledgerSearch').value = ledgerState.q;
        renderLedger();
        const host = U.$('#orderLedger');
        if (host && host.scrollIntoView) host.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }

    /* 批量 */
    const batchFile = U.$('#batchFile');
    const batchDrop = U.$('#batchDrop');
    const readFile = (file) => {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => importBatch(reader.result);
      reader.readAsText(file, 'utf-8');
    };
    if (batchDrop && batchFile) {
      batchDrop.addEventListener('click', () => batchFile.click());
      batchFile.addEventListener('change', () => readFile(batchFile.files && batchFile.files[0]));
    }
    const tpl = U.$('#batchTemplate');
    if (tpl) tpl.addEventListener('click', batchTemplate);
    const paste = U.$('#batchText');
    if (paste) paste.addEventListener('input', () => importBatch(paste.value));
    const bScan = U.$('#batchScan');
    if (bScan) bScan.addEventListener('click', runBatch);
    const bCancel = U.$('#batchCancel');
    if (bCancel) bCancel.addEventListener('click', () => { batchCancel = true; U.toast('正在取消批量扫描…', 'warn'); });
    const bExp = U.$('#batchExport');
    if (bExp) bExp.addEventListener('click', batchExportCSV);

    RB.orderStore.subscribe(() => {
      populateCountryFilter();
      renderLedger();
      renderMini();
      renderHeatmap();
    });

    const mini = U.$('#orderLedgerMini');
    if (mini) {
      mini.addEventListener('click', (e) => {
        const row = e.target.closest('[data-mini-order]');
        if (!row) return;
        const id = row.getAttribute('data-mini-order');
        RB.app.go('order');
        setTimeout(() => loadRecord(id), 120);
      });
    }
  };

  WB.refresh = function () {
    if (!document.querySelector('#view-order.is-active')) return;
    renderLedger();
    renderMini();
    renderHeatmap();
  };

  WB.loadSample = function () {
    RB.app.go('order');
    return U.nextFrame().then(() => {
      applyOrder(S.sampleOrder());
      renderAgentCards();
      renderTimeline('idle');
      U.toast('已载入示例订单', 'ok');
    });
  };

  WB.current = function () { return lastScan; };
})();