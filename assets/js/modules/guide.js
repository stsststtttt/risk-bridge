/* ==========================================================
   模块六：新手引导（3 步） + 图标按钮无障碍补齐
   - 首次进入自动打开，localStorage 记录已读
   - 侧栏「新手引导」可重新打开
   - 隐私/无痕模式下 localStorage 异常不影响使用
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const KEY = 'rb_guide_seen_v1';

  const LABELS = {
    agentClear: '清空会话', agentClose: '收起助手', btnMenu: '打开导航', btnSettings: '模型设置',
    settingsClose: '关闭设置', checklistClose: '关闭整改清单', kbClose: '关闭知识库'
  };

  const STEPS = [
    { t: '① 风险总览', d: '首页聚合汇率、单据、物流、政策四类信号，四维平均 36 / 38 / 40 / 23，加权综合 35 分；下方实时风险流与订单台账可直接跳转。', v: 'overview', go: '风险总览' },
    { t: '② 订单多智能体扫描', d: '在「订单多智能体风控」录入订单，四个智能体并行给出子分与命中规则；支持批量导入、版本台账（v1–v5）与国家 × 品类热力图。', v: 'order', go: '订单工作台' },
    { t: '③ 报告与分享', d: '扫描后可导出 PDF / HTML 报告（含二维码、置信度、数据来源与评分口径），并生成 1200×630 分享卡片。', v: 'assistant', go: 'AI 助手' }
  ];

  let idx = 0;
  let modal = null;

  function seen() {
    try { return !!localStorage.getItem(KEY); } catch (e) { return false; }
  }
  function markSeen() {
    try { localStorage.setItem(KEY, '1'); } catch (e) { /* 隐私模式忽略 */ }
  }

  function build() {
    if (modal) return;
    modal = document.createElement('div');
    modal.className = 'modal-backdrop';
    modal.id = 'guideModal';
    modal.hidden = true;
    modal.innerHTML = '<div class="modal guide-modal" role="dialog" aria-modal="true" aria-labelledby="guideTitle">' +
      '<header class="modal-head"><div><h2 id="guideTitle">新手引导</h2><p>3 步了解 RiskBridge 风控中枢</p></div>' +
      '<button class="icon-btn icon-btn--sm" id="guideClose" aria-label="关闭引导"><svg viewBox="0 0 24 24" fill="none"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></button></header>' +
      '<div class="modal-body guide-body"><div class="guide-dots" id="guideDots"></div><div class="guide-content" id="guideContent"></div></div>' +
      '<footer class="modal-foot"><button class="btn btn-ghost" id="guideSkip">跳过</button><div class="modal-foot-right">' +
      '<button class="btn btn-ghost" id="guidePrev">上一步</button><button class="btn btn-primary" id="guideNext">下一步</button></div></footer></div>';
    document.body.appendChild(modal);

    modal.querySelector('#guideClose').addEventListener('click', close);
    modal.querySelector('#guideSkip').addEventListener('click', close);
    modal.querySelector('#guidePrev').addEventListener('click', () => { if (idx > 0) { idx--; render(); } });
    modal.querySelector('#guideNext').addEventListener('click', () => {
      if (idx < STEPS.length - 1) { idx++; render(); } else close();
    });
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  }

  function render() {
    const s = STEPS[idx];
    modal.querySelector('#guideDots').innerHTML = STEPS.map((_, i) =>
      '<span class="guide-dot' + (i === idx ? ' is-active' : '') + '"></span>').join('');
    const content = modal.querySelector('#guideContent');
    content.innerHTML = '<div class="guide-step"><span class="guide-step-no">STEP ' + (idx + 1) + ' / ' + STEPS.length + '</span>' +
      '<h3>' + s.t + '</h3><p>' + s.d + '</p>' +
      '<button class="btn btn-ghost guide-go" type="button">前往' + s.go + '</button></div>';
    modal.querySelector('#guidePrev').disabled = idx === 0;
    modal.querySelector('#guideNext').textContent = idx === STEPS.length - 1 ? '完成' : '下一步';
    content.querySelector('.guide-go').addEventListener('click', () => {
      close();
      RB.app.go(s.v);
    });
  }

  function open() {
    build();
    idx = 0;
    render();
    modal.hidden = false;
    modal.setAttribute('aria-hidden', 'false');
  }

  function close() {
    if (!modal) return;
    modal.hidden = true;
    modal.setAttribute('aria-hidden', 'true');
    markSeen();
  }

  function a11y() {
    U.$$('.icon-btn').forEach((b) => {
      if (b.getAttribute('aria-label')) return;
      const label = b.getAttribute('title') || LABELS[b.id];
      if (label) b.setAttribute('aria-label', label);
    });
    const ring = U.$('#orderScoreRing');
    if (ring) {
      ring.setAttribute('role', 'img');
      if (!ring.getAttribute('aria-label')) ring.setAttribute('aria-label', '综合风险分，待扫描');
    }
    U.$$('#trendChart svg, #fxChart svg, #lgChart svg, #docChart svg').forEach((s) => {
      if (!s.getAttribute('aria-label')) s.setAttribute('aria-label', '风险趋势图');
    });
  }

  function init() {
    build();
    a11y();
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action="open-guide"]');
      if (b) { e.preventDefault(); open(); }
    });
    if (!seen()) setTimeout(open, 700);
  }

  RB.guide = { init: init, open: open, close: close };
  init();
})();