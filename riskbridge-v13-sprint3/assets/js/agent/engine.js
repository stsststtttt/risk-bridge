/* ==========================================================
   RiskBridge Agent 推理引擎
   - 本地规则引擎：意图识别 + 四类工具调用 + 结构化回答
   - 可选大模型增强：OpenAI 兼容 /chat/completions
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const D = RB.data;
  const agent = (RB.agent = {});

  const CFG_KEY = 'rb_agent_config_v1';
  const DEFAULT_CFG = { engine: 'local', base: '', key: '', model: '' };

  let config = Object.assign({}, DEFAULT_CFG);

  agent.loadConfig = function () {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) config = Object.assign({}, DEFAULT_CFG, JSON.parse(raw));
    } catch (e) { config = Object.assign({}, DEFAULT_CFG); }
    return config;
  };

  agent.getConfig = function () { return Object.assign({}, config); };

  agent.saveConfig = function (next) {
    config = Object.assign({}, DEFAULT_CFG, next || {});
    try { localStorage.setItem(CFG_KEY, JSON.stringify(config)); } catch (e) { /* 忽略存储异常 */ }
    agent.onConfigChange && agent.onConfigChange(config);
    return config;
  };

  agent.engineName = function () {
    return config.engine === 'llm' && config.key && config.base ? '大模型增强' : '本地引擎';
  };

  /* ---------------- 意图路由 ---------------- */
  const DEST_HINT = {
    '汉堡': '德国汉堡港', '鹿特丹': '荷兰鹿特丹港', '安特卫普': '比利时安特卫普港', '费利克斯托': '英国费利克斯托港',
    '洛杉矶': '美国洛杉矶港', '长滩': '美国长滩港', '纽约': '美国纽约港', '萨凡纳': '美国萨凡纳港',
    '新加坡': '新加坡港', '胡志明': '越南胡志明港', '林查班': '泰国林查班港', '巴生': '马来西亚巴生港',
    '雅加达': '印尼雅加达港', '杰贝阿里': '阿联酋杰贝阿里港', '达曼': '沙特达曼港',
    '桑托斯': '巴西桑托斯港', '德班': '南非德班港', '拉各斯': '尼日利亚拉各斯港',
    '东京': '日本东京港', '釜山': '韩国釜山港', '悉尼': '澳大利亚悉尼港', '墨尔本': '澳大利亚墨尔本港',
    '莫斯科': '俄罗斯莫斯科（班列）', '阿拉木图': '哈萨克斯坦阿拉木图',
    '那瓦舍瓦': '印度那瓦舍瓦港', '钦奈': '印度钦奈港', '吉大港': '孟加拉吉大港'
  };

  const PAIR_HINT = [
    { kw: ['美元', '美金', 'usd', '美刀'], code: 'USD/CNY' },
    { kw: ['欧元', 'eur'], code: 'EUR/CNY' },
    { kw: ['英镑', 'gbp'], code: 'GBP/CNY' },
    { kw: ['日元', 'jpy', '日币'], code: 'JPY/CNY' },
    { kw: ['澳元', 'aud'], code: 'AUD/CNY' }
  ];

  function has(text, words) {
    let n = 0;
    words.forEach((w) => { if (text.indexOf(w) !== -1) n++; });
    return n;
  }

  function detectPair(text) {
    for (const p of PAIR_HINT) {
      if (has(text, p.kw) > 0) return p.code;
    }
    return 'USD/CNY';
  }

  let lastRoute = null;
  const FOLLOW_RE = /^(那它呢|它呢|那这个呢|这个呢|继续|然后呢|接着|再说说|展开|详细点|具体点|再具体)/;
  function cloneRoute(r, extra) {
    const c = Object.assign({}, r, extra || {});
    c.args = Object.assign({}, r.args || {});
    return c;
  }

  const KW = {
    fx: ['汇率', '美元', '美金', '人民币', '欧元', '英镑', '日元', '澳元', 'usd', 'cny', 'eur', 'gbp', 'jpy', 'aud',
      '结汇', '汇兑', '贬值', '升值', '走势', '敞口', '对冲', '汇率风险', '远期', '掉期', '外汇', '换汇'],
    docs: ['单据', '发票', '报关单', '装箱单', 'hs编码', 'hs code', '纠错', '校验', '单证', '合规分', '整改', 'invoice', 'packing', '报关', '审单', '单证审核'],
    logistics: ['物流', '海运', '空运', '港口', '航线', '红海', '时效', '船期', '承运', '运输', '发货', '班列', '拼箱', '整柜',
      '到港', '清关', '滞港', '运价', '舱位', '苏伊士', '巴拿马', '好望角', '通关', '报关行'],
    policy: ['政策', '关税', '退税', '原产地', 'rcep', 'cbam', '合规', '认证', '法规', '欧盟', '美国', '东盟', '监管',
      'gpsr', 'epr', 'fda', 'saber', '反倾销', '外汇申报', '9610', '9710', '9810', 'form e', '产地证'],
    overview: ['风险', '简报', '总览', '概况', '整体', '本周', '今日', '汇总', '全局', '公司', '业务']
  };

  function route(text) {
    const t = text.toLowerCase();
    /* 上下文指代：沿用上一轮汇率 / 物流 / 政策 / 单据条件 */
    if (lastRoute && ['fx', 'logistics', 'policy', 'docs', 'order'].indexOf(lastRoute.intent) >= 0 &&
        FOLLOW_RE.test(t.trim())) {
      return cloneRoute(lastRoute, { follow: true });
    }
    const scores = {};
    for (const k in KW) scores[k] = has(t, KW[k]);

    if (/^(hi|hello|help)\b|你好|您好|你能做什么|能做什么|你有哪些能力|介绍一下自己|使用说明/.test(t)) {
      return { intent: 'help', tool: null, args: {} };
    }

    if (/数据口径|口径|数据来源|数据源|四维权重|权重(是|怎么|如何|分配|比例)|智能体.*定义|评分.*(口径|依据|怎么算)|统计口径/.test(t)) {
      return { intent: 'scope', tool: null, args: {} };
    }

    if (/知识库|加载知识|导入知识|导入政策|知识条目|自定义知识|\bkb\b/i.test(t)) {
      return {
        intent: 'knowledge',
        tool: '知识库管理',
        args: {},
        open: /打开|管理|导入|加载/.test(t)
      };
    }

    /* 长文本单据优先 */
    if (text.length > 120 && /(invoice|发票|报关单|装箱单|hs\s*code)/i.test(text)) {
      return { intent: 'docs', tool: '单据校验引擎', args: { mode: 'text' }, text: text };
    }

    /* 订单多智能体扫描 */
    if (/多智能体|订单台账/.test(t) ||
        (/订单/.test(t) && /扫描|评分|风险|报告|台账|多智能体/.test(t))) {
      return { intent: 'order', tool: '多智能体订单扫描', args: { agents: 4 } };
    }

    const order = ['policy', 'logistics', 'docs', 'fx', 'overview'];
    let best = 'overview', bestScore = 0;
    order.forEach((k) => {
      if (scores[k] > bestScore) { bestScore = scores[k]; best = k; }
    });
    if (bestScore === 0) {
      if (/示例|sample|演示|试试/.test(t)) return { intent: 'docs', tool: '单据校验引擎', args: { sample: true }, sample: true };
      return { intent: 'help', tool: null, args: {} };
    }

    if (best === 'fx') {
      const code = detectPair(t);
      const consult = /影响|损失|敞口|对冲|建议|怎么办|如何应对|贬值|升值|压力/.test(t);
      return { intent: 'fx', tool: '汇率风险引擎', args: { code: code, consult: consult }, code: code, consult: consult };
    }
    if (best === 'docs') {
      const sample = /示例|sample|演示|试试/.test(t);
      return { intent: 'docs', tool: '单据校验引擎', args: { sample: sample }, sample: sample };
    }
    if (best === 'logistics') {
      let dest = '';
      for (const key in DEST_HINT) {
        if (text.indexOf(key) !== -1) { dest = DEST_HINT[key]; break; }
      }
      let mode = 'sea';
      if (/空运|air/.test(t)) mode = 'air';
      else if (/班列|铁路|rail/.test(t)) mode = 'rail';
      else if (/快递|express/.test(t)) mode = 'express';
      else if (/拼箱|lcl/.test(t)) mode = 'sea-lcl';
      let cargo = 'general';
      if (/电池|带电|锂电/.test(t)) cargo = 'battery';
      else if (/易碎/.test(t)) cargo = 'fragile';
      else if (/冷链|温控/.test(t)) cargo = 'cold';
      else if (/危险品|化工|危化/.test(t)) cargo = 'danger';
      return {
        intent: 'logistics', tool: '物流风险筛查引擎',
        args: { dest: dest, mode: mode, cargo: cargo },
        dest: dest || '德国汉堡港', mode: mode, cargo: cargo
      };
    }
    if (best === 'policy') {
      return { intent: 'policy', tool: '政策知识检索', args: { query: text }, query: text };
    }
    return { intent: 'overview', tool: '四维风险聚合', args: {} };
  }

  /* ---------------- 工具执行 ---------------- */
  async function runTool(r, text) {
    const t0 = performance.now();
    let data = null;

    if (r.intent === 'fx') {
      data = RB.fx.snapshot(r.code);
      data.consult = r.consult;
    } else if (r.intent === 'logistics') {
      const carrier = r.mode === 'air' ? 'sf' : r.mode === 'express' ? 'dhl' : r.mode === 'rail' ? 'cr' : 'cosco';
      data = RB.logistics.screen({
        dest: r.dest, mode: r.mode, cargo: r.cargo,
        origin: '上海港', carrier: carrier, value: 35, urgent: /急|时效|最迟|交期/.test(text)
      });
    } else if (r.intent === 'policy') {
      data = { query: r.query, results: RB.policy.searchForAgent(r.query, 4) };
    } else if (r.intent === 'docs') {
      if (r.sample) {
        const sample = D.docSamples.invoice;
        const res = RB.docs.validate(sample.text);
        data = { sample: sample.name, sourceText: sample.text, result: res, loaded: false };
        try {
          RB.docs.loadSample('invoice');
          data.loaded = true;
        } catch (e) { /* 页面未就绪时忽略 */ }
      } else if (r.text) {
        data = { result: RB.docs.validate(r.text), sourceText: r.text };
      } else {
        data = { result: null };
      }
    } else if (r.intent === 'knowledge') {
      const stats = RB.knowledge
        ? RB.knowledge.stats()
        : { builtin: D.policies.length, custom: 0, total: D.policies.length };
      const items = RB.knowledge
        ? RB.knowledge.custom().slice(0, 5).map((p) => ({ title: p.title, region: p.region, category: p.category }))
        : [];
      data = { stats: stats, items: items, opened: false };
      if (r.open && RB.knowledge) {
        RB.knowledge.open();
        data.opened = true;
      }
    } else if (r.intent === 'order') {
      let orderInput = RB.scoring.sampleOrder();
      const m = String(text || '').match(/((?:PO|CI|INV|ORD)[-\s]?[A-Za-z0-9-]{3,})/i);
      if (m) {
        const rec = RB.orderStore.findByNo(m[1]);
        if (rec) orderInput = RB.orchestrator.fromRecord(rec).order;
      }
      const scan = await RB.orchestrator.scan(orderInput);
      RB.orchestrator.save(scan);
      data = scan;
    } else if (r.intent === 'overview') {
      data = buildOverviewData();
    }

    return { data: data, ms: Math.max(1, Math.round(performance.now() - t0)) };
  }

  function buildOverviewData() {
    const fx = RB.fx.snapshot('USD/CNY');
    const lg = RB.logistics.screen({ dest: '德国汉堡港', mode: 'sea', cargo: 'general' });
    const pol = RB.policy.searchForAgent('合规 原产地 关税', 2);
    return {
      fx: fx,
      logistics: { score: lg.score, level: lg.level.name, eta: lg.etaDays, region: lg.regionName, events: lg.events.slice(0, 2).map((e) => e.title) },
      policy: pol.map((p) => ({ title: p.title, region: p.region, summary: p.summary })),
      docs: {
        highRisk: (D.kpis.find((k) => k.key === 'docs') || {}).value || 3,
        pending: 12
      },
      brief: RB.overview.briefText().text
    };
  }

  /* ---------------- 工具结果回写看板 ---------------- */
  function syncDashboard(r, data, text) {
    const store = RB.store;
    if (!store || !data) return null;
    const today = U.fmt.date(new Date());

    if (r.intent === 'fx') {
      if (RB.fx.syncFromAgent) RB.fx.syncFromAgent(data.code);
      store.record({
        module: 'fx',
        level: data.triggered ? 'high' : 'mid',
        title: 'AI 复核 ' + data.code + '：30 日 ' + U.fmt.pct(data.chg30),
        desc: data.triggered
          ? '触发汇兑预警，敞口 ' + data.exposure + ' 万美元，建议锁定 50%–60%'
          : '未触发预警，年化波动率 ' + U.fmt.num(data.vol, 1) + '%，维持监控',
        key: 'fx|' + data.code + '|' + today
      });
      if (data.triggered) {
        store.bumpKpi('alerts', 1, 'AI 复核：' + data.code + ' 触发汇兑预警', 'fx-alert|' + data.code + '|' + today);
      } else {
        store.bumpKpi('alerts', 0, 'AI 复核：' + data.code + ' 未触发预警', 'fx-alert|' + data.code + '|' + today);
      }
      return { view: 'fx', label: '汇率模块已同步至 ' + data.code };
    }

    if (r.intent === 'logistics') {
      if (RB.logistics.applyAgentInput) {
        RB.logistics.applyAgentInput({
          dest: data.dest, mode: data.mode, cargo: r.cargo,
          value: 35, urgent: /急|时效|最迟|交期/.test(text)
        });
      }
      store.record({
        module: 'logistics',
        level: data.score >= 58 ? 'high' : 'mid',
        title: 'AI 筛查 ' + data.origin + ' → ' + data.dest + '：' + data.score + ' 分',
        desc: data.level.name + ' · 预计 ' + data.etaDays + ' 天 · 成本增量 ' + U.fmt.num(data.costDelta, 1) + ' 万美元',
        key: 'lg|' + data.dest + '|' + data.mode
      });
      store.setNote('exposure', 'AI 最新筛查：' + data.regionName + ' ' + data.score + ' 分');
      return { view: 'logistics', label: '物流模块已回填并渲染筛查结果' };
    }

    if (r.intent === 'docs' && data.result) {
      const res = data.result;
      const no = (res.fields && res.fields.invoiceNo) || '未编号单据';
      if (!data.sample && data.sourceText && RB.docs.silentApply) {
        RB.docs.silentApply(data.sourceText, '智能体导入单据');
      }
      store.record({
        module: 'docs',
        level: res.score < 55 ? 'high' : 'mid',
        title: 'AI 校验单据 ' + no + '：合规分 ' + res.score,
        desc: '发现 ' + res.issues.length + ' 项问题（严重 ' + res.counts.high + '），' + res.level,
        key: 'docs|' + no
      });
      if (res.score < 55) {
        store.bumpKpi('docs', 1, 'AI 校验：' + no + ' 纳入高风险清单', 'docs-risk|' + no);
      } else {
        store.setNote('docs', 'AI 校验：' + no + ' 合规分 ' + res.score);
      }
      return { view: 'docs', label: '单据模块已同步校验结果与整改清单' };
    }

    if (r.intent === 'policy' && data.results && data.results.length) {
      const top = data.results[0];
      if (RB.policy && RB.policy.focus) RB.policy.focus(top.id);
      store.record({
        module: 'policy',
        level: 'mid',
        title: 'AI 命中政策：' + top.title,
        desc: '检索到 ' + data.results.length + ' 条相关条目 · 来源：' + top.source,
        key: 'policy|' + top.id
      });
      return { view: 'policy', label: '政策库已定位到匹配条目' };
    }

    if (r.intent === 'order' && data && data.total != null) {
      const top = (data.results || []).slice().sort((a, b) => b.score - a.score)[0];
      store.record({
        module: top ? top.key : 'docs',
        level: data.level.key,
        title: '多智能体扫描 ' + data.order.orderNo + '：综合 ' + data.total + ' 分',
        desc: (top ? top.name + ' 风险最高（' + top.score + ' 分）；' : '') +
          (data.actions[0] ? '首要处置：' + data.actions[0].title : ''),
        key: 'order|' + data.order.orderNo + '|' + today
      });
      store.setNote('exposure', '最新订单 ' + data.order.orderNo + ' 综合 ' + data.total + ' 分');
      if (RB.workbench && RB.workbench.refresh) RB.workbench.refresh();
      return { view: 'order', label: '综合 ' + data.total + ' 分，已写入订单台账' };
    }

    if (r.intent === 'knowledge') {
      return { view: 'policy', label: '知识库共 ' + data.stats.total + ' 条，已合并进检索' };
    }

    if (r.intent === 'overview') {
      store.record({
        module: 'fx',
        level: 'mid',
        title: 'AI 生成今日风险研判',
        desc: '四维聚合 · 已回写总览指标与行动清单',
        key: 'overview|' + today
      });
      return { view: 'overview', label: '总览指标与风险流已刷新' };
    }

    return null;
  }

  /* ---------------- 本地回答生成 ---------------- */
  const fxLevel = (s) => (s.triggered ? '已触发预警' : '未触发预警');

  function answerFx(d) {
    const pct = U.fmt.pct(d.chg30);
    const dir = d.chg30 < 0 ? '人民币相对走强' : '人民币相对走弱';
    const lossWan = Math.abs(d.chg30) / 100 * d.exposure * 10000 * d.last / 10000;
    let md = '### ' + d.code + ' 汇率风险速览\n';
    md += '当前报价 **' + d.last.toFixed(4) + '**，近 30 日累计 **' + pct + '**（' + dir + '），年化波动率 **' + U.fmt.num(d.vol, 1) + '%**。\n\n';
    md += '- 预警状态：**' + fxLevel(d) + '**，预警线 ' + d.line.toFixed(4) + '（阈值 ' + d.threshold.toFixed(1) + '%）\n';
    md += '- 区间高低：' + d.high.toFixed(4) + ' / ' + d.low.toFixed(4) + '，MA20 为 ' + d.ma20.toFixed(4) + '\n';
    md += '- 以 ' + d.exposure + ' 万美元应收敞口估算，潜在汇兑影响约 **' + U.fmt.num(lossWan, 1) + ' 万元人民币**\n\n';
    md += '### 建议动作\n';
    md += '1. 本周内完成 **' + (d.triggered ? '50%–60%' : '30%–40%') + '** 敞口的远期结汇锁定，避免敞口继续暴露\n';
    md += '2. 剩余敞口可使用「买入看跌期权 + 卖出看涨期权」的风险逆转结构，设置结汇保底价\n';
    md += '3. 与欧洲客户协商部分订单改用欧元或人民币计价，形成自然对冲\n';
    md += '4. 若 30 日内需要付汇，优先使用美元账户余额直接支付，减少结售汇次数\n\n';
    md += '> 数据口径：RiskBridge 演示数据集 · 中国外汇交易中心中间价';
    return md;
  }

  function answerLogistics(d) {
    const lv = d.level;
    let md = '### 物流风险筛查：' + d.origin + ' → ' + d.dest + '\n';
    md += '综合评分 **' + d.score + '/100（' + lv.name + '）**，运输方式 ' + d.modeName + '，预计时效约 **' + d.etaDays + ' 天**，成本增量约 **' + U.fmt.num(d.costDelta, 1) + ' 万美元**。\n\n';
    md += '### 风险因子\n';
    const label = { geo: '航线地缘', port: '港口拥堵', carrier: '承运稳定', cargo: '货物合规', time: '时效压力' };
    Object.keys(label).forEach((k) => {
      md += '- ' + label[k] + '：**' + Math.round(d.factors[k]) + '**' + (d.factors[k] >= 70 ? '（偏高）' : '') + '\n';
    });
    md += '\n### 主要事件\n';
    d.events.slice(0, 3).forEach((e) => {
      md += '- **' + e.title + '**：' + e.desc + '（' + e.impact + '）\n';
    });
    md += '\n### 建议动作\n';
    /* 事件类条目已在“主要事件”展示，这里避免重复列出同标题的建议 */
    const eventTitles = {};
    (d.events || []).forEach((e) => { eventTitles[e.title] = true; });
    const acts = d.advice.filter((a) => !eventTitles[a.title]);
    (acts.length ? acts : d.advice).slice(0, 4).forEach((a, i) => {
      md += (i + 1) + '. ' + a.title + '：' + a.desc + '\n';
    });
    md += '\n> 依据：RiskBridge 航线事件库 + 承运人准班率模型，评分随事件更新动态变化。';
    return md;
  }

  function answerPolicy(d) {
    if (!d.results.length) {
      return '### 未检索到直接匹配的政策条目\n可以尝试更具体的关键词，例如「RCEP 原产地」「出口退税」「欧盟 CBAM」「美国 301 关税」「9610 监管代码」。\n\n也可以告诉我你的**商品品类 + 目标市场 + 贸易方式**，我来帮你定位适用政策。';
    }
    let md = '### 政策检索结果\n针对「' + d.query + '」，知识库命中 **' + d.results.length + '** 条相关条目：\n\n';
    d.results.forEach((p, i) => {
      md += '**[' + (i + 1) + '] ' + p.title + '**（' + p.region + ' · ' + p.category + '）\n';
      md += p.summary + '\n';
      md += p.points.slice(0, 2).map((pt) => '- ' + pt).join('\n') + '\n\n';
    });
    const top = d.results[0];
    md += '### 操作建议\n';
    md += '1. 先核对 **HS 编码与目的国**是否落在该政策适用范围，避免误用优惠税率\n';
    md += '2. 按「' + top.title + '」准备单证材料，重点检查单证一致性\n';
    md += '3. 涉及强制生效日期的条款，建议在合同条款中约定合规责任与费用分担\n\n';
    md += '> 知识库为演示数据，实务请核对官方最新文件。' + (top.custom ? '（自定义条目请核对原文）' : '');
    return md;
  }

  function answerDocs(d) {
    if (!d.result) {
      return '### 单据识别与纠错\n请把单据内容直接粘贴到对话中，或上传文件到「单据识别纠错」模块，我会自动抽取字段并校验。\n\n你也可以说「用示例发票演示一下」，我会立即跑一遍完整校验流程。\n\n**当前支持的核心校验规则**\n- HS 编码位数（6 位国际 / 10 位中国申报）\n- 单价 × 数量与总金额勾稽\n- 毛重与净重逻辑\n- 发票日期与开船日先后关系\n- 申报币种与合同币种一致性\n- CIF/CFR 项下运费保费声明\n- 目的港与买方所在国一致性\n- 原产国、单号格式、关键字段完整性';
    }
    const r = d.result;
    const src = d.sample ? '（示例：' + d.sample + '）' : '';
    let md = '### 单据校验结论' + src + '\n';
    md += '合规评分 **' + r.score + '/100（' + r.level + '）**，识别 **' + Object.keys(r.fields).length + '** 个字段，发现 **' + r.issues.length + '** 项问题';
    if (r.issues.length) {
      md += '（严重 ' + r.counts.high + ' / 警告 ' + r.counts.mid + ' / 提示 ' + r.counts.low + '）。\n\n';
    } else {
      md += '。\n\n';
    }
    if (r.issues.length) {
      md += '### 优先整改\n';
      r.issues.slice(0, 4).forEach((i, idx) => {
        const tag = i.sev === 'high' ? '严重' : i.sev === 'mid' ? '警告' : '提示';
        md += (idx + 1) + '. **[' + tag + '] ' + i.title + '** — ' + i.fix + '\n';
      });
      md += '\n';
    }
    const bad = r.issues.filter((i) => i.sev !== 'low');
    if (bad.length) {
      md += '### 出运前检查\n';
      md += '1. 由单证员与业务员双人交叉复核 HS 编码、金额与币种\n';
      md += '2. 确保发票、装箱单、报关单三单的品名、数量、金额完全一致\n';
      md += '3. 保留合同与收汇凭证，以应对海关价格质疑\n\n';
    }
    md += '> 提示：可在「单据识别纠错」模块查看完整字段对照与整改清单。';
    return md;
  }

  function answerOverview(d) {
    let md = '### 今日风险研判\n';
    md += '综合四维信号，当前**汇兑与物流**风险偏高，单据合规与政策适配处于可控区间。\n\n';
    md += '**1. 汇率**\n' + d.fx.code + ' 近 30 日 ' + U.fmt.pct(d.fx.chg30) + '，' + fxLevel(d.fx) + '；年化波动率 ' + U.fmt.num(d.fx.vol, 1) + '%。\n\n';
    md += '**2. 物流**\n' + d.logistics.region + ' 航线评分 **' + d.logistics.score + '/100（' + d.logistics.level + '）**，预计时效 ' + d.logistics.eta + ' 天。\n\n';
    md += '**3. 单据**\n' + d.docs.highRisk + ' 份高风险单据待整改，另有 ' + d.docs.pending + ' 份待复核。\n\n';
    md += '**4. 政策**\n' + d.policy.map((p) => p.title).join('；') + '。\n\n';
    md += '### 本周行动清单\n';
    md += '1. 锁定 40%–60% 美元敞口的远期结汇\n';
    md += '2. 交期 ≤ 40 天的欧洲订单评估中欧班列替代方案\n';
    md += '3. 完成高风险单据的 HS 编码与金额勾稽整改\n';
    md += '4. 在 25 日前完成 CBAM 季度数据归集\n\n';
    md += '> 数据口径：RiskBridge 四维风险模型 · 演示数据集';
    return md;
  }

  function answerHelp() {
    return '### 我是 RiskBridge 风控智能体\n我可以直接调用四个风控工具为你分析问题：\n\n' +
      '- **汇率风险**：查询币种走势、测算敞口损失、生成对冲建议\n' +
      '- **单据校验**：抽取发票/报关单字段，按 12 条规则纠错并输出整改清单\n' +
      '- **物流筛查**：按起运地、目的港、运输方式输出风险评分与替代路线\n' +
      '- **政策问答**：检索关税、原产地、退税、合规认证等政策并给出出处\n\n' +
      '### 可以直接这样问\n' +
      '1. 美元汇率最近走势怎么样？我该怎么结汇？\n' +
      '2. 帮我校验一张商业发票，看看有没有问题\n' +
      '3. 上海到汉堡的海运现在风险高吗？\n' +
      '4. RCEP 原产地累积规则怎么用？\n\n' +
      '- **订单多智能体**：四智能体并行扫描，输出综合风险分、处置方案与 PDF 报告\n' +
      '- **知识库管理**：加载自定义政策，与内置库合并检索\n\n' +
      '> 已挂载 4 个工具；每次工具调用都会把结论同步回看板的指标卡与风险流。';
  }

  function answerKnowledge(d) {
    const s = d.stats;
    let md = '### 外贸知识库状态\n';
    md += '当前可检索 **' + s.total + '** 条：内置政策 **' + s.builtin + '** 条 + 自定义条目 **' + s.custom + '** 条。\n\n';
    md += 'BM25 索引已将两类内容合并，政策问答、详情页与智能体工具调用共享同一份数据。\n\n';
    if (d.items && d.items.length) {
      md += '### 最近导入\n';
      d.items.forEach((p, i) => {
        md += (i + 1) + '. **' + p.title + '**（' + p.region + ' · ' + p.category + '）\n';
      });
      md += '\n';
    }
    md += '### 如何加载知识库\n';
    md += '1. 进入「政策知识库」页面，点击右上角 **管理知识库**\n';
    md += '2. 拖入 JSON / Markdown / TXT 文件，或粘贴条目后点击「加入知识库」\n';
    md += '3. 导入成功后，检索结果、政策指标与风险流会立即更新\n\n';
    md += '> 格式：JSON 数组或 { "policies": [...] }；Markdown 使用 # 标题 + region/category/summary +「- 要点」';
    if (d.opened) md += '\n\n> 已为你打开知识库管理窗口。';
    return md;
  }

  function answerOrder(d) {
    let md = '### 多智能体订单扫描：' + d.order.orderNo + '\n';
    md += '综合风险 **' + d.total + '/100（' + d.level.name + '）**，四智能体并行耗时 **' + d.ms + 'ms**。\n\n';
    md += '### 四维评分\n';
    (d.contributions || []).forEach((c) => {
      md += '- ' + c.name + '：**' + (c.score == null ? '—' : c.score) + '** 分（权重 ' +
        Math.round(c.weight * 100) + '%，贡献 ' + c.contribution + '）\n';
    });
    md += '\n### 关键发现\n';
    const top = (d.results || []).slice().sort((a, b) => b.score - a.score)[0];
    if (top) {
      md += '风险最高的是 **' + top.name + '（' + top.score + ' 分）**。\n';
      (top.findings || []).slice(0, 2).forEach((f) => {
        md += '- **' + f.title + '**：' + f.desc + '\n';
      });
    }
    md += '\n### 处置方案\n';
    (d.actions || []).slice(0, 4).forEach((a, i) => {
      md += (i + 1) + '. **' + a.title + '** — ' + a.desc + '\n';
    });
    md += '\n> 已写入订单台账；可进入「订单多智能体风控」查看明细并导出 PDF 报告。';
    return md;
  }

  function answerScope() {
    return RB.dataScope ? RB.dataScope.text() : '### 数据口径\n暂时无法读取口径数据，请稍后重试。';
  }

  function localAnswer(r, data, text) {
    if (r.intent === 'scope') return answerScope();
    if (r.intent === 'knowledge') return answerKnowledge(data);
    if (r.intent === 'order') return answerOrder(data);
    if (r.intent === 'fx') return answerFx(data);
    if (r.intent === 'logistics') return answerLogistics(data);
    if (r.intent === 'policy') return answerPolicy(data);
    if (r.intent === 'docs') return answerDocs(data);
    if (r.intent === 'overview') return answerOverview(data);
    return answerHelp();
  }

  function chipsFor(r, data) {
    if (r.intent === 'scope') {
      return ['权重是怎么分配的？', '数据来源有哪些？', '综合分怎么算？', '台账 12 单是怎么统计的？'];
    }
    if (r.intent === 'fx') {
      return ['如果人民币继续升值 3% 会损失多少？', '给我一份美元敞口对冲方案', '查一下欧元兑人民币走势'];
    }
    if (r.intent === 'logistics') {
      return ['这条航线有替代路线吗？', '空运到汉堡的风险如何？', '帮我评估美国洛杉矶港的时效'];
    }
    if (r.intent === 'policy') {
      return ['RCEP 原产地证书怎么申请？', '欧盟 CBAM 需要准备什么数据？', '出口退税的三流一致怎么保证？'];
    }
    if (r.intent === 'docs') {
      return ['用示例报关单演示校验', 'HS 编码应该填几位？', '金额勾稽不一致怎么改？'];
    }
    if (r.intent === 'knowledge') {
      return ['知识库有多少条？', '如何导入自定义政策？', '打开知识库管理'];
    }
    if (r.intent === 'order') {
      return ['这个订单最该先处理什么？', '如果改用预付款，风险会降多少？', '查看订单台账'];
    }
    return ['给我一份本周风险应对清单', '美元汇率现在适合结汇吗？', '上海到汉堡海运风险高吗？', '知识库有多少条？'];
  }

  /* ---------------- 大模型增强 ---------------- */
  const SYS_PROMPT = [
    '你是 RiskBridge，一名服务中国跨境电商与外贸企业的风控智能体。',
    '你具备四个工具：汇率风险引擎、单据校验引擎、物流风险筛查引擎、政策知识检索。',
    '系统已经把工具返回的结构化数据提供给你，请严格基于这些数据回答，不要编造数字。',
    '回答要求：简体中文；先给结论，再给依据；分点列出可执行动作；数字保留合适精度；',
    '涉及政策时标注来源，并提醒以官方文件为准；控制在 400 字以内，使用 Markdown。'
  ].join('\n');

  let history = [];

  async function callLLM(userText, r, data) {
    const base = (config.base || '').replace(/\/+$/, '');
    if (!base || !config.key || !config.model) throw new Error('missing-config');
    const url = /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    const payload = {
      model: config.model,
      temperature: 0.35,
      messages: [
        { role: 'system', content: SYS_PROMPT },
        { role: 'system', content: '工具返回数据（JSON）：\n' + JSON.stringify(data, null, 2).slice(0, 6000) },
        ...history,
        { role: 'user', content: userText }
      ]
    };
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.key },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      if (!res.ok) throw new Error('http-' + res.status);
      const json = await res.json();
      const content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
      if (!content) throw new Error('empty');
      return String(content).trim();
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------------- 主入口 ---------------- */
  agent.run = async function (text) {
    const input = String(text || '').trim();
    if (!input) return null;

    const r = route(input);
    const trace = [];
    let data = null;
    let sync = null;

    if (r.tool) {
      const out = await runTool(r, input);
      data = out.data;
      trace.push({ name: r.tool, args: describeArgs(r), ms: out.ms, ok: true });
      sync = syncDashboard(r, data, input);
    }

    let answer = '';
    let engineUsed = 'local';

    if (config.engine === 'llm' && config.key && config.base && config.model) {
      try {
        answer = await callLLM(input, r, data);
        engineUsed = 'llm';
      } catch (err) {
        answer = localAnswer(r, data, input);
        answer += '\n\n> 大模型接口调用失败（' + (err.name === 'AbortError' ? '超时' : err.message) + '），以上由本地引擎生成。';
      }
    } else {
      answer = localAnswer(r, data, input);
    }

    if (r.intent !== 'help' && r.intent !== 'scope') lastRoute = r;
    history.push({ role: 'user', content: input });
    history.push({ role: 'assistant', content: answer.replace(/[#>*`]/g, '').slice(0, 800) });
    if (history.length > 12) history = history.slice(-12);

    const refs = (r.intent === 'policy' && data && data.results)
      ? data.results.slice(0, 2).map((p) => ({
          id: p.id, title: p.title, source: p.source,
          similarity: typeof p.similarity === 'number' ? p.similarity : 0
        }))
      : [];

    return {
      answer: answer,
      trace: trace,
      chips: chipsFor(r, data),
      intent: r.intent,
      engine: engineUsed,
      sync: sync,
      refs: refs
    };
  };

  function describeArgs(r) {
    if (r.intent === 'scope') return '统一口径源 · v1.3';
    if (r.intent === 'fx') return r.code;
    if (r.intent === 'logistics') return r.dest + ' · ' + r.mode;
    if (r.intent === 'policy') return 'BM25 · k=4';
    if (r.intent === 'docs') return r.sample ? '示例发票' : '文本解析';
    if (r.intent === 'knowledge') return '本地 KB · 合并索引';
    if (r.intent === 'order') return '4 agents · 并行扫描';
    return '四维聚合';
  }

  agent.reset = function () { history = []; };
  agent.history = function () { return history.slice(); };
})();