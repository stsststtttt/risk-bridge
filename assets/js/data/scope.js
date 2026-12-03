/* ==========================================================
   统一数据口径数据源（Single Source of Truth）
   - 对话「数据口径」意图、口径弹窗均读取本模块，避免多处各写一份
   - 数字与【数据口径】保持一致：四维权重 0.25/0.30/0.25/0.20
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const scope = (RB.dataScope = {});

  scope.version = 'v1.3';
  scope.snapshot = '2026-12-02 09:30';

  scope.agents = [
    { key: 'docs', name: '单据核验智能体', short: '单据', desc: '字段抽取 + 12 条校验规则纠错', weight: 0.25 },
    { key: 'fx', name: '汇率风险智能体', short: '汇率', desc: '币种走势、敞口测算与对冲建议', weight: 0.30 },
    { key: 'logistics', name: '物流风险智能体', short: '物流', desc: '航线地缘、港口拥堵与时效', weight: 0.25 },
    { key: 'policy', name: '政策合规智能体', short: '政策', desc: 'BM25 检索内置 14 条政策', weight: 0.20 }
  ];

  scope.sources = [
    '内置演示数据集，快照时间 2026-12-02 09:30',
    '汇率序列为内置演示快照（USD/CNY 7.1264，30 日 −2.71%，年化波动 6.2%）',
    '政策知识库内置 14 条（自定义导入不计入 14 条）',
    '单据校验规则 12 条；智能体工具 4 个，与四智能体一一对应',
    '全部评分由本地规则引擎生成，运行时零外部依赖、可完全离线演示'
  ];

  scope.summary = {
    orders: 12,
    records: 27,
    avg: 35,
    high: 3,
    mid: 2,
    low: 7,
    dims: { docs: 36, fx: 38, logistics: 40, policy: 23 },
    composite: 35
  };

  function weightOf(key) {
    const W = (RB.scoring && RB.scoring.WEIGHTS) || {};
    const v = W[key];
    return typeof v === 'number' ? v : 0;
  }

  function pct(v) {
    return Math.round(v * 100) + '%';
  }

  /* 对话用 Markdown */
  scope.text = function () {
    const lines = [];
    lines.push('### 数据口径 · RiskBridge ' + scope.version);
    lines.push('');
    lines.push('**智能体定义与权重（4 个，固定）**');
    scope.agents.forEach((a) => {
      lines.push('- ' + a.short + ' · ' + pct(weightOf(a.key) || a.weight) + '：' + a.desc);
    });
    lines.push('');
    lines.push('**综合分**：综合风险分 = Σ（子智能体风险分 × 有效权重），分数 0–100，越高风险越高。');
    lines.push('**评级阈值（全站唯一）**：≥65 高风险 / 40–64 中风险 / <40 低风险；单据维例外：合规分 <40 计入“高风险单据”。');
    lines.push('');
    lines.push('**台账口径**：' + scope.summary.orders + ' 单（去重订单号）/ ' + scope.summary.records +
      ' 条扫描记录（含历史版本 v1–v5，默认展示每单最新版本），平均综合风险 ' + scope.summary.avg +
      ' 分，高 ' + scope.summary.high + ' / 中 ' + scope.summary.mid + ' / 低 ' + scope.summary.low + '。');
    lines.push('**四维分布**：单据 ' + scope.summary.dims.docs + ' / 汇率 ' + scope.summary.dims.fx +
      ' / 物流 ' + scope.summary.dims.logistics + ' / 政策 ' + scope.summary.dims.policy +
      '，加权综合 ' + scope.summary.composite + '.00。');
    lines.push('**置信度**：基于关键字段完整度，异常维度降权后重新归一；例如未上传单据文本时单据维置信度 60%，其余三维按比例放大回 1.00。');
    lines.push('');
    lines.push('**数据来源**');
    scope.sources.forEach((s) => lines.push('- ' + s));
    return lines.join('\n');
  };

  /* 口径弹窗用 HTML（与对话同源） */
  scope.html = function () {
    const agentRows = scope.agents.map((a) =>
      '<li><b>' + a.short + '</b> · ' + pct(weightOf(a.key) || a.weight) + '：' + a.desc + '</li>').join('');
    const sourceRows = scope.sources.map((s) => '<li>' + s + '</li>').join('');
    return '<div class="scope-block"><h3>智能体定义与权重</h3><ul>' + agentRows + '</ul></div>' +
      '<div class="scope-block"><h3>评分与评级</h3>' +
      '<p>综合分 = Σ（子分 × 有效权重），0–100，越高风险越高。</p>' +
      '<p>评级阈值：≥65 高风险 / 40–64 中风险 / &lt;40 低风险；单据维例外：合规分 &lt;40 计入“高风险单据”。</p></div>' +
      '<div class="scope-block"><h3>台账与四维分布</h3>' +
      '<p>台账 ' + scope.summary.orders + ' 单 / ' + scope.summary.records + ' 条记录，平均 ' + scope.summary.avg +
      ' 分，高 ' + scope.summary.high + ' / 中 ' + scope.summary.mid + ' / 低 ' + scope.summary.low + '。</p>' +
      '<p>四维：单据 ' + scope.summary.dims.docs + ' / 汇率 ' + scope.summary.dims.fx + ' / 物流 ' +
      scope.summary.dims.logistics + ' / 政策 ' + scope.summary.dims.policy + '，加权 ' + scope.summary.composite + '.00。</p></div>' +
      '<div class="scope-block"><h3>数据来源</h3><ul>' + sourceRows + '</ul></div>';
  };

  scope.markdown = scope.text;
})();