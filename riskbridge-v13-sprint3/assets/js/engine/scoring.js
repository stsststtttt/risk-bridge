/* ==========================================================
   多智能体风险评分模型（数据计算层）
   - 四维权重、风险等级、国家/品类/条款风险因子
   - 所有分数统一为 0-100，分值越高风险越大
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;

  const scoring = (RB.scoring = {});

  /* 四智能体权重（可在扩展时调整，总和为 1） */
  scoring.WEIGHTS = { docs: 0.25, fx: 0.30, logistics: 0.25, policy: 0.20 };

  scoring.AGENTS = [
    { key: 'docs', name: '单据核验智能体', short: '单据', color: '#b8800a', soft: '#fdf4e0',
      desc: '识别 PO/CI 字段错误、贸易条款与付款方式风险', icon: 'doc' },
    { key: 'fx', name: '汇率研判智能体', short: '汇率', color: '#1a66b0', soft: '#eaf2fb',
      desc: '测算币种波动与敞口损失，输出备货与结汇建议', icon: 'fx' },
    { key: 'logistics', name: '物流通关智能体', short: '物流', color: '#c93b3b', soft: '#fceceb',
      desc: '筛查目的国关税、扣货、禁运与认证要求', icon: 'ship' },
    { key: 'policy', name: '政策合规智能体', short: '政策', color: '#0d8f83', soft: '#e4f6f3',
      desc: '检索报关、退税、合规新规，输出政策提示', icon: 'policy' }
  ];

  scoring.AGENT_KEYS = scoring.AGENTS.map((a) => a.key);

  scoring.agentMeta = function (key) {
    return scoring.AGENTS.find((a) => a.key === key) || scoring.AGENTS[0];
  };

  /* 风险等级：低 / 中 / 高 */
  scoring.level = function (score) {
    if (score == null || isNaN(score)) {
      return { name: '待评估', key: 'none', cls: 'chip', color: '#8b9cad', soft: '#f1f5f9' };
    }
    if (score >= 65) return { name: '高风险', key: 'high', cls: 'chip--danger', color: '#c93b3b', soft: '#fceceb' };
    if (score >= 40) return { name: '中风险', key: 'mid', cls: 'chip--warn', color: '#b8800a', soft: '#fdf4e0' };
    return { name: '低风险', key: 'low', cls: 'chip--ok', color: '#19915f', soft: '#e6f6ee' };
  };

  /* 加权综合评分；缺失维度自动按剩余权重归一化 */
  scoring.composite = function (parts) {
    let sum = 0;
    let weight = 0;
    scoring.AGENT_KEYS.forEach((k) => {
      const v = parts && parts[k];
      if (v == null || isNaN(v)) return;
      const w = scoring.WEIGHTS[k];
      sum += Number(v) * w;
      weight += w;
    });
    if (!weight) return null;
    return Math.round(U.clamp(sum / weight, 0, 100));
  };

  /* 评分置信度：基于关键字段完整度（0–1） */
  scoring.confidence = function (order) {
    const o = order || {};
    const conf = { docs: 1, fx: 1, logistics: 1, policy: 1 };
    if (!String(o.docText || '').trim()) conf.docs = 0.6;
    if (!Number(o.amount)) conf.fx = 0.7;
    if (!Number(o.etaDays)) conf.logistics = 0.7;
    if (!String(o.buyerCountry || '').trim()) conf.policy = 0.7;
    return conf;
  };

  /* 有效权重：权重 × 置信度后重新归一，总和为 1.00 */
  scoring.effectiveWeights = function (conf) {
    const c = conf || { docs: 1, fx: 1, logistics: 1, policy: 1 };
    const eff = {};
    let sum = 0;
    scoring.AGENT_KEYS.forEach((k) => {
      eff[k] = scoring.WEIGHTS[k] * (c[k] == null ? 1 : c[k]);
      sum += eff[k];
    });
    scoring.AGENT_KEYS.forEach((k) => { eff[k] = sum ? eff[k] / sum : 0; });
    return eff;
  };

  /* 带置信度的加权综合分 */
  scoring.compositeConf = function (scores, conf) {
    const w = scoring.effectiveWeights(conf);
    let sum = 0;
    scoring.AGENT_KEYS.forEach((k) => {
      const v = scores && scores[k];
      if (v == null || isNaN(v)) return;
      sum += Number(v) * w[k];
    });
    return Math.round(U.clamp(sum, 0, 100));
  };

  /* ---------------- 国家 / 地区风险库 ---------------- */
  scoring.COUNTRIES = [
    { name: '美国', region: 'uswc', port: '美国洛杉矶港', tariff: 12, inspect: 6, cert: 'FDA / FCC / UL', riskBase: 46 },
    { name: '加拿大', region: 'uswc', port: '美国西雅图港', tariff: 9, inspect: 5, cert: 'Health Canada', riskBase: 40 },
    { name: '德国', region: 'eu', port: '德国汉堡港', tariff: 8, inspect: 5, cert: 'CE / GPSR / EPR', riskBase: 44 },
    { name: '荷兰', region: 'eu', port: '荷兰鹿特丹港', tariff: 8, inspect: 4, cert: 'CE / EPR', riskBase: 40 },
    { name: '英国', region: 'eu', port: '英国费利克斯托港', tariff: 9, inspect: 5, cert: 'UKCA / EPR', riskBase: 42 },
    { name: '法国', region: 'eu', port: '荷兰鹿特丹港', tariff: 9, inspect: 5, cert: 'CE / EPR', riskBase: 43 },
    { name: '日本', region: 'jp', port: '日本东京港', tariff: 6, inspect: 3, cert: 'PSE / JIS', riskBase: 28 },
    { name: '韩国', region: 'jp', port: '韩国釜山港', tariff: 8, inspect: 4, cert: 'KC', riskBase: 32 },
    { name: '新加坡', region: 'sea', port: '新加坡港', tariff: 4, inspect: 2, cert: 'IMDA', riskBase: 24 },
    { name: '越南', region: 'sea', port: '越南胡志明港', tariff: 6, inspect: 5, cert: 'CR 认证', riskBase: 34 },
    { name: '泰国', region: 'sea', port: '泰国林查班港', tariff: 7, inspect: 5, cert: 'TISI', riskBase: 35 },
    { name: '马来西亚', region: 'sea', port: '马来西亚巴生港', tariff: 6, inspect: 4, cert: 'SIRIM', riskBase: 33 },
    { name: '印度尼西亚', region: 'sea', port: '印尼雅加达港', tariff: 10, inspect: 9, cert: 'SNI', riskBase: 48 },
    { name: '阿联酋', region: 'me', port: '阿联酋杰贝阿里港', tariff: 8, inspect: 4, cert: 'ESMA', riskBase: 38 },
    { name: '沙特阿拉伯', region: 'me', port: '沙特达曼港', tariff: 10, inspect: 7, cert: 'SABER / SASO', riskBase: 50 },
    { name: '巴西', region: 'sa', port: '巴西桑托斯港', tariff: 16, inspect: 12, cert: 'INMETRO / ANVISA', riskBase: 62 },
    { name: '阿根廷', region: 'sa', port: '阿根廷布宜诺斯艾利斯港', tariff: 14, inspect: 10, cert: 'IRAM', riskBase: 58 },
    { name: '南非', region: 'af', port: '南非德班港', tariff: 11, inspect: 8, cert: 'NRCS', riskBase: 50 },
    { name: '尼日利亚', region: 'af', port: '尼日利亚拉各斯港', tariff: 13, inspect: 11, cert: 'SONCAP / PVoC', riskBase: 58 },
    { name: '印度', region: 'in', port: '印度那瓦舍瓦港', tariff: 14, inspect: 10, cert: 'BIS', riskBase: 56 },
    { name: '澳大利亚', region: 'au', port: '澳大利亚悉尼港', tariff: 7, inspect: 8, cert: 'RCM / 生物安全', riskBase: 38 },
    { name: '俄罗斯', region: 'ru', port: '俄罗斯莫斯科（班列）', tariff: 11, inspect: 9, cert: 'EAC / 制裁合规', riskBase: 54 }
  ];

  scoring.country = function (name) {
    return scoring.COUNTRIES.find((c) => c.name === name) || scoring.COUNTRIES[2];
  };

  /* ---------------- 品类风险 ---------------- */
  scoring.CATEGORIES = [
    { name: '消费电子', adj: 6, cert: 'CE / FCC / 锂电池 UN38.3' },
    { name: '带电产品', adj: 10, cert: 'UN38.3 / 危包证 / MSDS' },
    { name: '家居用品', adj: 2, cert: 'REACH / 包装 EPR' },
    { name: '服装鞋帽', adj: 1, cert: '纤维标签 / REACH' },
    { name: '美妆个护', adj: 7, cert: 'CPNP / FDA 注册' },
    { name: '食品接触材料', adj: 8, cert: 'FDA / LFGB' },
    { name: '机械设备', adj: 5, cert: 'CE 机械指令' },
    { name: '汽车配件', adj: 4, cert: 'E-Mark / DOT' }
  ];

  scoring.category = function (name) {
    return scoring.CATEGORIES.find((c) => c.name === name) || scoring.CATEGORIES[2];
  };

  /* ---------------- 贸易条款与付款方式 ---------------- */
  scoring.INCOTERMS = [
    { code: 'EXW', adj: 10, note: '买方全程控制运输，卖方交货后风险转移但收款保障弱' },
    { code: 'FOB', adj: 6, note: '装船后风险转移，需关注指定货代与提单控制' },
    { code: 'FCA', adj: 5, note: '承运人接管即转移风险，适合集装箱运输' },
    { code: 'CFR', adj: 4, note: '卖方付运费，需明确卸货与目的港费用分担' },
    { code: 'CIF', adj: 3, note: '卖方承担运费与保险，注意保险覆盖范围' },
    { code: 'CPT', adj: 4, note: '卖方付运费至指定地点，风险提前转移' },
    { code: 'CIP', adj: 3, note: '卖方承担运费与保险，适合高价值货物' },
    { code: 'DAP', adj: 8, note: '卖方负责运至目的地，目的国清关与滞港风险较高' },
    { code: 'DDP', adj: 12, note: '卖方承担目的国关税与清关，税务与合规风险最大' }
  ];

  scoring.PAYMENTS = [
    { code: '预付电汇', adj: 2, note: '款到发货，资金风险最低' },
    { code: 'T/T', adj: 5, note: '电汇结算，需关注尾款回收节点' },
    { code: 'L/C', adj: 8, note: '信用证结算，注意软条款与单证不符点' },
    { code: 'D/P', adj: 14, note: '付款交单，买方拒付时货物滞留目的港' },
    { code: 'D/A', adj: 18, note: '承兑交单，存在钱货两空风险' },
    { code: 'O/A 赊销', adj: 22, note: '赊销账期，需评估买方信用与收汇保障' }
  ];

  scoring.incoterm = function (code) {
    return scoring.INCOTERMS.find((x) => x.code === code) || scoring.INCOTERMS[4];
  };
  scoring.payment = function (code) {
    return scoring.PAYMENTS.find((x) => x.code === code) || scoring.PAYMENTS[1];
  };

  /* 币种 → 汇率对 */
  scoring.pairOf = function (currency) {
    const map = { USD: 'USD/CNY', EUR: 'EUR/CNY', GBP: 'GBP/CNY', JPY: 'JPY/CNY', AUD: 'AUD/CNY' };
    return map[String(currency || '').toUpperCase()] || null;
  };

  /* ---------------- 示例订单 ---------------- */
  scoring.sampleOrder = function () {
    const D = RB.data;
    return {
      orderNo: 'PO-2026-1024',
      buyerCountry: '德国',
      category: '消费电子',
      amount: 48000,
      currency: 'USD',
      incoterm: 'CIF',
      payment: 'T/T',
      paymentDays: 30,
      etaDays: 35,
      docText: D.docSamples.invoice.text
    };
  };

  scoring.blankOrder = function () {
    return {
      orderNo: '',
      buyerCountry: '德国',
      category: '消费电子',
      amount: 50000,
      currency: 'USD',
      incoterm: 'FOB',
      payment: 'T/T',
      paymentDays: 30,
      etaDays: 30,
      docText: ''
    };
  };
})();