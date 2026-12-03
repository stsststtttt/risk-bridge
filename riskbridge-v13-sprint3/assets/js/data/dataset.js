/* ==========================================================
   数据层：汇率序列 / 风险事件 / 单据样例 / 物流事件 / 政策库
   说明：全部为内置演示数据集，围绕真实业务规则构建，离线可用。
   ========================================================== */
(function () {
  'use strict';
  const RB = (window.RB = window.RB || {});
  const U = RB.utils;
  const D = (RB.data = {});

  /* ---------------- 日期工具 ---------------- */
  const TODAY = new Date();
  TODAY.setHours(9, 30, 0, 0);

  function daysAgo(n) {
    const d = new Date(TODAY);
    d.setDate(d.getDate() - n);
    return d;
  }
  D.today = TODAY;
  D.daysAgo = daysAgo;

  /* ---------------- 汇率序列 ---------------- */
  const PAIRS = [
    { code: 'USD/CNY', label: '美元 / 人民币', base: 7.1264, seed: 20211, change30: -2.71, vol: 0.0042, unit: 'CNY', note: '中国外汇交易中心中间价（演示）' },
    { code: 'EUR/CNY', label: '欧元 / 人民币', base: 7.7318, seed: 33217, change30: 1.26, vol: 0.0048, unit: 'CNY', note: '中国外汇交易中心中间价（演示）' },
    { code: 'GBP/CNY', label: '英镑 / 人民币', base: 9.0420, seed: 44189, change30: -0.62, vol: 0.0051, unit: 'CNY', note: '中国外汇交易中心中间价（演示）' },
    { code: 'JPY/CNY', label: '日元(100) / 人民币', base: 4.7350, seed: 55301, change30: -2.63, vol: 0.0062, unit: 'CNY', note: '每 100 日元折人民币（演示）' },
    { code: 'AUD/CNY', label: '澳元 / 人民币', base: 4.6820, seed: 66433, change30: 0.84, vol: 0.0055, unit: 'CNY', note: '中国外汇交易中心中间价（演示）' }
  ];

  function buildSeries(pair, days) {
    const rnd = U.rng(pair.seed);
    const raw = [];
    let v = 100;
    for (let i = 0; i < days; i++) {
      v *= 1 + (rnd() - 0.5) * pair.vol * 3;
      v *= 1 + pair.change30 / 100 / 30;
      raw.push(v);
    }
    /* 第一步：让最后一天等于基准价 */
    const scale0 = pair.base / raw[days - 1];
    const s = raw.map((x) => x * scale0);
    /* 第二步：校准近 30 日累计变化，使其与业务口径一致 */
    const actual = s[days - 1] / s[days - 30] - 1;
    const ratio = (1 + pair.change30 / 100) / (1 + actual);
    for (let i = 0; i < 30; i++) {
      const idx = days - 30 + i;
      const w = i / 29;
      s[idx] = s[idx] * (1 + (ratio - 1) * w);
    }
    /* 第三步：重新锚定基准价，比例保持不变 */
    const scale1 = pair.base / s[days - 1];
    return s.map((x) => U.round(x * scale1, 4));
  }

  D.MAX_DAYS = 90;
  D.pairs = PAIRS.map((p) => {
    const series = buildSeries(p, D.MAX_DAYS);
    return Object.assign({}, p, { series });
  });

  D.pairByCode = function (code) {
    return D.pairs.find((p) => p.code === code) || D.pairs[0];
  };

  D.labels = function (days) {
    const out = [];
    for (let i = days - 1; i >= 0; i--) out.push(U.fmt.dateShort(daysAgo(i)));
    return out;
  };

  D.slice = function (series, days) {
    return series.slice(series.length - days);
  };

  D.stats = function (series, days) {
    const s = D.slice(series, days);
    const last = s[s.length - 1];
    const first = s[0];
    const chg = ((last - first) / first) * 100;
    const high = Math.max.apply(null, s);
    const low = Math.min.apply(null, s);
    const rets = [];
    for (let i = 1; i < s.length; i++) rets.push(Math.log(s[i] / s[i - 1]));
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance = rets.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / rets.length;
    const vol = Math.sqrt(variance * 252) * 100;
    const ma = (window) => {
      const part = s.slice(Math.max(0, s.length - window));
      return part.reduce((a, b) => a + b, 0) / part.length;
    };
    return { last, first, chg, high, low, vol, ma20: ma(20), ma5: ma(5) };
  };

  /* ---------------- 总览 KPI ---------------- */
  D.kpis = [
    { key: 'alerts', label: '今日活跃预警', value: 9, unit: '条', delta: 2, deltaLabel: '较昨日', tone: 'red', icon: 'alert',
      spark: [3, 5, 4, 6, 5, 7, 9] },
    { key: 'docs', label: '高风险单据', value: 3, unit: '份', delta: -1, deltaLabel: '待整改 12 份', tone: 'amber', icon: 'doc',
      spark: [6, 5, 5, 4, 4, 4, 3] },
    { key: 'exposure', label: '在途风险敞口', value: 386, unit: '万美元', delta: 12.4, deltaLabel: '环比', tone: 'blue', icon: 'ship',
      spark: [280, 310, 296, 340, 362, 371, 386] },
    { key: 'policy', label: '本周政策更新', value: 5, unit: '条', delta: 1, deltaLabel: '含 2 条强制生效', tone: 'green', icon: 'policy',
      spark: [2, 3, 2, 4, 3, 4, 5] }
  ];

  /* ---------------- 风险事件流 ---------------- */
  D.riskEvents = [
    { id: 'ev1', module: 'fx', level: 'high', title: 'USD/CNY 30 日累计下行 2.71%', desc: '跌破企业设定的 1.5% 汇兑损失阈值，建议启动分批结汇。', at: daysAgo(0) },
    { id: 'ev2', module: 'logistics', level: 'high', title: '红海航线持续绕行好望角', desc: '上海→汉堡航线时效延长 10–14 天，单箱成本上升约 900 美元。', at: daysAgo(0) },
    { id: 'ev3', module: 'docs', level: 'mid', title: '发票 HS 编码位数不足', desc: 'INV-2026-0917 使用 6 位 HS 编码，中国出口申报需 10 位。', at: daysAgo(1) },
    { id: 'ev4', module: 'policy', level: 'mid', title: '欧盟 CBAM 季度报告窗口临近', desc: '2026 年 Q4 报告须在季度结束后一个月内提交，逾期将影响进口商信用。', at: daysAgo(1) },
    { id: 'ev5', module: 'logistics', level: 'mid', title: '美西港口劳资谈判进入关键期', desc: '洛杉矶/长滩锚地等待时间上升至 3.2 天，建议预留缓冲。', at: daysAgo(2) },
    { id: 'ev6', module: 'fx', level: 'low', title: 'JPY/CNY 波动率升至 9.8%', desc: '日元结算订单建议采用远期结汇锁定成本。', at: daysAgo(2) },
    { id: 'ev7', module: 'policy', level: 'low', title: 'RCEP 原产地累积规则适用指引更新', desc: '区域内中间品可累积计算原产成分，建议复核 Form RCEP 申报。', at: daysAgo(3) },
    { id: 'ev8', module: 'docs', level: 'mid', title: '装箱单毛重小于净重', desc: 'PKG-2026-0412 重量逻辑异常，可能被海关质疑申报真实性。', at: daysAgo(3) },
    { id: 'ev9', module: 'logistics', level: 'low', title: '新加坡港加注排队时间回落', desc: '平均等待 0.8 天，东南亚航线舱位紧张状况缓解。', at: daysAgo(4) }
  ];

  /* 让风险事件文案与实际序列保持一致 */
  (function syncNarrative() {
    const usd = D.stats(D.pairByCode('USD/CNY').series, 30);
    const ev1 = D.riskEvents.find((e) => e.id === 'ev1');
    if (ev1) {
      ev1.title = 'USD/CNY 30 日累计 ' + U.fmt.pct(usd.chg) + '，触发汇兑预警';
      ev1.desc = '跌破企业设定的 1.5% 汇兑损失阈值（当前 ' + U.fmt.pct(usd.chg) + '），建议启动分批结汇。';
    }
    const jpy = D.stats(D.pairByCode('JPY/CNY').series, 30);
    const ev6 = D.riskEvents.find((e) => e.id === 'ev6');
    if (ev6) ev6.title = 'JPY/CNY 年化波动率升至 ' + U.fmt.num(jpy.vol, 1) + '%';
  })();

  D.moduleMeta = {
    fx: { name: '汇率', color: '#1a66b0', soft: '#eaf2fb' },
    docs: { name: '单据', color: '#b8800a', soft: '#fdf4e0' },
    logistics: { name: '物流', color: '#c93b3b', soft: '#fceceb' },
    policy: { name: '政策', color: '#0d8f83', soft: '#e4f6f3' }
  };

  /* 近 14 天四类信号趋势 */
  D.trend = (function () {
    const labels = [];
    for (let i = 13; i >= 0; i--) labels.push(U.fmt.dateShort(daysAgo(i)));
    const rnd = U.rng(88112);
    const mk = (base, amp) => labels.map((_, i) => Math.max(0, Math.round(base + Math.sin(i / 2.1) * amp + rnd() * amp)));
    return {
      labels,
      series: [
        { name: '汇率', color: '#1a66b0', values: mk(2.2, 1.6), area: true },
        { name: '物流', color: '#c93b3b', values: mk(1.5, 1.4) },
        { name: '单据', color: '#b8800a', values: mk(1.1, 1.2) },
        { name: '政策', color: '#0d8f83', values: mk(0.7, 0.9) }
      ]
    };
  })();

  D.riskMix = [
    { name: '汇率波动', value: 34, color: '#1a66b0' },
    { name: '物流延误', value: 29, color: '#c93b3b' },
    { name: '单据合规', value: 22, color: '#b8800a' },
    { name: '政策变更', value: 15, color: '#0d8f83' }
  ];

  /* ---------------- 物流数据 ---------------- */
  D.origins = ['上海港', '宁波舟山港', '深圳盐田港', '青岛港', '天津港', '广州南沙港', '义乌（铁路）', '成都（铁路）'];

  D.regions = {
    eu: {
      name: '西北欧', base: 52,
      dests: ['德国汉堡港', '荷兰鹿特丹港', '比利时安特卫普港', '英国费利克斯托港'],
      factors: { geo: 78, port: 66, carrier: 34, cargo: 28, time: 55 },
      events: [
        { title: '红海—苏伊士通行受限', level: 'high', desc: '船舶多绕行好望角，西北欧航线单程增加 10–14 天。', impact: '+10~14 天 / +USD 900-1300/FEU' },
        { title: '汉堡港堆场利用率 91%', level: 'mid', desc: '铁路接驳拥堵，提柜等待时间 2.4 天。', impact: '+1~3 天' }
      ],
      advice: [
        { type: 'risk', title: '预留 14 天交付缓冲', desc: '合同交期按 45 天以上倒排，避免触发违约金条款。' },
        { type: 'risk', title: '启用替代路径', desc: '高时效订单可改走「中欧班列 + 欧洲内陆卡派」，时效约 26–32 天。' },
        { type: 'ok', title: '升级货物运输险', desc: '投保一切险并附加战争险，覆盖绕行期间的额外风险。' }
      ]
    },
    uswc: {
      name: '美西', base: 44,
      dests: ['美国洛杉矶港', '美国长滩港', '美国奥克兰港', '美国西雅图港'],
      factors: { geo: 22, port: 62, carrier: 40, cargo: 30, time: 48 },
      events: [
        { title: 'ILA 劳资谈判不确定', level: 'mid', desc: '码头作业效率波动，存在短期罢工风险。', impact: '+2~5 天 / 滞港费风险' },
        { title: '洛杉矶锚地等待 3.2 天', level: 'mid', desc: '旺季舱位与底盘车紧张。', impact: '+2~4 天' }
      ],
      advice: [
        { type: 'risk', title: '美东/美西双港口分流', desc: '将 30% 货量改配美东萨凡纳或纽约港，降低单港拥堵敞口。' },
        { type: 'ok', title: '锁定舱位与底盘车', desc: '提前 3 周向承运人锁定舱位，规避旺季甩柜。' }
      ]
    },
    useast: {
      name: '美东', base: 38,
      dests: ['美国纽约港', '美国萨凡纳港', '美国休斯顿港'],
      factors: { geo: 20, port: 44, carrier: 32, cargo: 30, time: 42 },
      events: [
        { title: '巴拿马运河通行配额', level: 'mid', desc: '吃水限制导致部分船舶减载或绕行。', impact: '+3~7 天' }
      ],
      advice: [
        { type: 'ok', title: '优先选择苏伊士路径船期', desc: '核对船期是否经巴拿马运河，必要时改配经苏伊士的船。' }
      ]
    },
    sea: {
      name: '东南亚', base: 26,
      dests: ['新加坡港', '越南胡志明港', '泰国林查班港', '马来西亚巴生港', '印尼雅加达港'],
      factors: { geo: 18, port: 30, carrier: 22, cargo: 24, time: 30 },
      events: [
        { title: '季风期港口作业窗口收窄', level: 'mid', desc: '11–1 月强降雨影响装卸效率。', impact: '+1~3 天' }
      ],
      advice: [
        { type: 'ok', title: '保持当前路径', desc: '整体风险可控，建议维持船期并预留 3 天缓冲。' }
      ]
    },
    me: {
      name: '中东', base: 58,
      dests: ['阿联酋杰贝阿里港', '沙特达曼港', '卡塔尔多哈港'],
      factors: { geo: 74, port: 38, carrier: 36, cargo: 32, time: 52 },
      events: [
        { title: '霍尔木兹海峡地缘风险', level: 'high', desc: '区域局势紧张，保险费率上调。', impact: '战争险附加费 +0.15%~0.35%' },
        { title: '红海绕行影响船期', level: 'mid', desc: '部分船公司调整中东航线挂靠顺序。', impact: '+4~8 天' }
      ],
      advice: [
        { type: 'risk', title: '投保战争险与罢工险', desc: '中东航线务必附加战争险，核查保单除外责任。' },
        { type: 'risk', title: '避开高风险时段', desc: '与客户协商分批发运，降低单票货值集中度。' }
      ]
    },
    sa: {
      name: '南美', base: 55,
      dests: ['巴西桑托斯港', '巴西里约热内卢港', '智利圣安东尼奥港', '阿根廷布宜诺斯艾利斯港'],
      factors: { geo: 34, port: 72, carrier: 46, cargo: 34, time: 60 },
      events: [
        { title: '桑托斯港海关罢工', level: 'high', desc: '清关效率下降，滞港费按天累积。', impact: '+5~10 天' },
        { title: '南美东岸舱位紧张', level: 'mid', desc: '旺季运价上涨 15%–20%。', impact: '+USD 600-900/FEU' }
      ],
      advice: [
        { type: 'risk', title: '清关资料前置预审', desc: '提前完成 NCM 编码与发票领事认证，缩短清关链条。' },
        { type: 'risk', title: '采用 DAP 需谨慎', desc: '目的港滞港费风险高，建议改 CIF/CIP 由买方承担到港后费用。' }
      ]
    },
    af: {
      name: '非洲', base: 50,
      dests: ['南非德班港', '尼日利亚拉各斯港', '肯尼亚蒙巴萨港', '埃及亚历山大港'],
      factors: { geo: 46, port: 62, carrier: 44, cargo: 34, time: 52 },
      events: [
        { title: '德班港设备与拥堵问题', level: 'mid', desc: '码头设备检修，泊位等待 2–4 天。', impact: '+3~6 天' },
        { title: '外汇管制与清关合规', level: 'mid', desc: '部分国家要求 SONCAP / PVoC 认证。', impact: '可能退运' }
      ],
      advice: [
        { type: 'risk', title: '提前办理产品符合性认证', desc: '尼日利亚 SONCAP、肯尼亚 PVoC 须在出运前完成。' }
      ]
    },
    jp: {
      name: '日韩', base: 20,
      dests: ['日本东京港', '日本大阪港', '韩国釜山港'],
      factors: { geo: 12, port: 24, carrier: 18, cargo: 26, time: 26 },
      events: [
        { title: '航线运行稳定', level: 'low', desc: '船期准班率 92%，无明显异常事件。', impact: '基本无影响' }
      ],
      advice: [
        { type: 'ok', title: '维持现有方案', desc: '风险处于低位，可优先保障舱位成本。' }
      ]
    },
    au: {
      name: '澳新', base: 30,
      dests: ['澳大利亚悉尼港', '澳大利亚墨尔本港', '新西兰奥克兰港'],
      factors: { geo: 20, port: 34, carrier: 26, cargo: 44, time: 34 },
      events: [
        { title: '生物安全检疫趋严', level: 'mid', desc: '木质包装需 ISPM 15 处理，违者面临高额罚金。', impact: '查验延误 2~5 天' }
      ],
      advice: [
        { type: 'risk', title: '核查木质包装熏蒸证明', desc: '确认 IPPC 标识与熏蒸证书在有效期内。' }
      ]
    },
    ru: {
      name: '俄罗斯及中亚', base: 48,
      dests: ['俄罗斯莫斯科（班列）', '波兰马拉舍维奇（班列）', '哈萨克斯坦阿拉木图'],
      factors: { geo: 52, port: 40, carrier: 36, cargo: 48, time: 56 },
      events: [
        { title: '阿拉山口/霍尔果斯口岸拥堵', level: 'mid', desc: '换装等待 2–5 天，班列时效波动。', impact: '+2~5 天' },
        { title: '制裁合规审查加强', level: 'high', desc: '涉俄货物需核查最终用户与双用途物项。', impact: '可能扣货' }
      ],
      advice: [
        { type: 'risk', title: '开展最终用户尽职调查', desc: '留存最终用户声明与物项用途说明，规避合规风险。' },
        { type: 'ok', title: '班列与海铁联运比价', desc: '对比班列与海运+铁路方案，平衡时效与成本。' }
      ]
    },
    in: {
      name: '南亚', base: 40,
      dests: ['印度那瓦舍瓦港', '印度钦奈港', '斯里兰卡科伦坡港', '孟加拉吉大港'],
      factors: { geo: 26, port: 58, carrier: 38, cargo: 32, time: 44 },
      events: [
        { title: '那瓦舍瓦港拥堵', level: 'mid', desc: '堆场饱和，平均等待 2.6 天。', impact: '+2~4 天' }
      ],
      advice: [
        { type: 'ok', title: '预留到港缓冲', desc: '建议在合同交期上增加 5 天缓冲。' }
      ]
    }
  };

  D.carriers = [
    { id: 'maersk', name: 'Maersk 马士基', reliability: 82 },
    { id: 'msc', name: 'MSC 地中海航运', reliability: 78 },
    { id: 'cosco', name: 'COSCO 中远海运', reliability: 85 },
    { id: 'cma', name: 'CMA CGM 达飞', reliability: 76 },
    { id: 'hapag', name: 'Hapag-Lloyd 赫伯罗特', reliability: 80 },
    { id: 'evergreen', name: 'Evergreen 长荣海运', reliability: 74 },
    { id: 'one', name: 'ONE 海洋网联', reliability: 73 },
    { id: 'sf', name: 'SF 顺丰国际', reliability: 88 },
    { id: 'dhl', name: 'DHL 国际快递', reliability: 87 },
    { id: 'cr', name: '中欧班列平台公司', reliability: 71 }
  ];

  D.cargoMeta = {
    general: { name: '普货', adj: 0, note: '常规货物，无特殊运输条件。' },
    battery: { name: '带电产品', adj: 9, note: '需 UN38.3 报告与危包证，部分承运人拒收。' },
    fragile: { name: '易碎品', adj: 5, note: '建议加强包装并投保破碎险。' },
    cold: { name: '冷链温控', adj: 7, note: '需全程温控记录，断链风险需重点评估。' },
    danger: { name: '化工危险品', adj: 14, note: '需 MSDS、危包证与合规申报，航线限制多。' }
  };

  /* ---------------- 单据样例 ---------------- */
  D.docSamples = {
    invoice: {
      name: '商业发票 · INV-2026-0917',
      type: '商业发票',
      text: [
        'COMMERCIAL INVOICE',
        'Invoice No.: INV-2026-0917',
        'Invoice Date: 2026-11-18',
        'Seller: Ningbo Sunrise Lighting Co., Ltd.',
        'Buyer: Hamburg Import GmbH, Germany',
        'Contract Currency: EUR',
        'Currency: USD',
        'Port of Loading: Ningbo, China',
        'Port of Discharge: Hamburg, Germany',
        'Trade Terms: CIF Hamburg',
        'Description: LED Desk Lamp',
        'HS Code: 9405.21',
        'Country of Origin: China',
        'Quantity: 1200 PCS',
        'Unit Price: USD 18.50',
        'Amount: USD 22,020.00',
        'Net Weight: 3600 KGS',
        'Gross Weight: 3200 KGS',
        'Packages: 200 CTNS',
        'ETD: 2026-11-15',
        'Vessel: MSC AURORA / V.226E'
      ].join('\n')
    },
    packing: {
      name: '装箱单 · PKG-2026-0412',
      type: '装箱单',
      text: [
        'PACKING LIST',
        'Packing List No.: PKG-2026-0412',
        'Date: 2026-11-16',
        'Shipper: Shenzhen Covo Technology Co., Ltd.',
        'Consignee: Rotterdam Retail B.V., Netherlands',
        'Port of Loading: Shenzhen, China',
        'Port of Discharge: Rotterdam, Netherlands',
        'Country of Origin: China',
        'Commodity: Wireless Charger',
        'HS Code: 8504.40.99',
        'Quantity: 800 PCS',
        'Packages: 80 CTNS',
        'Net Weight: 640 KGS',
        'Gross Weight: 712 KGS',
        'Measurement: 12.4 CBM',
        'ETD: 2026-11-14'
      ].join('\n')
    },
    customs: {
      name: '出口报关单 · CUS-2026-1102',
      type: '出口报关单',
      text: [
        '出口货物报关单',
        '报关单号: CUS-2026-1102',
        '申报日期: 2026-11-12',
        '境内发货人: 青岛海联机械有限公司',
        '境外收货人: Busan Machinery Co., Ltd., Korea',
        'Contract Currency: USD',
        '币种: USD',
        '装运港: 青岛港',
        '目的港: 釜山港',
        '贸易术语: FOB Qingdao',
        '商品编码: 8479899990',
        '商品名称: 自动化包装设备',
        '原产国: 中国',
        '数量: 12 SET',
        '单价: USD 4,850.00',
        '总金额: USD 58,200.00',
        '净重: 8,400 KGS',
        '毛重: 9,120 KGS',
        '件数: 12 CTNS',
        'ETD: 2026-11-13'
      ].join('\n')
    }
  };

  /* 单据字段定义（解析器使用） */
  D.docFields = [
    { key: 'invoiceNo', label: '单据编号', patterns: [/invoice\s*no\.?\s*[:：]\s*([^\n]+)/i, /packing\s*list\s*no\.?\s*[:：]\s*([^\n]+)/i, /报关单号\s*[:：]\s*([^\n]+)/i, /单据号\s*[:：]\s*([^\n]+)/i] },
    { key: 'invoiceDate', label: '单据日期', patterns: [/invoice\s*date\s*[:：]\s*([^\n]+)/i, /^date\s*[:：]\s*([^\n]+)/im, /申报日期\s*[:：]\s*([^\n]+)/i] },
    { key: 'seller', label: '出口方 / 发货人', patterns: [/seller\s*[:：]\s*([^\n]+)/i, /shipper\s*[:：]\s*([^\n]+)/i, /境内发货人\s*[:：]\s*([^\n]+)/i] },
    { key: 'buyer', label: '进口方 / 收货人', patterns: [/buyer\s*[:：]\s*([^\n]+)/i, /consignee\s*[:：]\s*([^\n]+)/i, /境外收货人\s*[:：]\s*([^\n]+)/i] },
    { key: 'contractCurrency', label: '合同币种', patterns: [/contract\s*currency\s*[:：]\s*([^\n]+)/i, /合同币种\s*[:：]\s*([^\n]+)/i] },
    { key: 'currency', label: '申报币种', patterns: [/^currency\s*[:：]\s*([^\n]+)/im, /币种\s*[:：]\s*([^\n]+)/i] },
    { key: 'pol', label: '装运港', patterns: [/port\s*of\s*loading\s*[:：]\s*([^\n]+)/i, /装运港\s*[:：]\s*([^\n]+)/i, /起运港\s*[:：]\s*([^\n]+)/i] },
    { key: 'pod', label: '目的港', patterns: [/port\s*of\s*discharge\s*[:：]\s*([^\n]+)/i, /destination\s*[:：]\s*([^\n]+)/i, /目的港\s*[:：]\s*([^\n]+)/i] },
    { key: 'terms', label: '贸易术语', patterns: [/trade\s*terms\s*[:：]\s*([^\n]+)/i, /incoterms?\s*[:：]\s*([^\n]+)/i, /贸易术语\s*[:：]\s*([^\n]+)/i] },
    { key: 'hs', label: 'HS 编码', patterns: [/hs\s*code\s*[:：]\s*([^\n]+)/i, /商品编码\s*[:：]\s*([^\n]+)/i, /HS编码\s*[:：]\s*([^\n]+)/i] },
    { key: 'origin', label: '原产国', patterns: [/country\s*of\s*origin\s*[:：]\s*([^\n]+)/i, /原产国\s*[:：]\s*([^\n]+)/i] },
    { key: 'qty', label: '数量', patterns: [/quantity\s*[:：]\s*([^\n]+)/i, /数量\s*[:：]\s*([^\n]+)/i] },
    { key: 'unitPrice', label: '单价', patterns: [/unit\s*price\s*[:：]\s*([^\n]+)/i, /单价\s*[:：]\s*([^\n]+)/i] },
    { key: 'amount', label: '总金额', patterns: [/^amount\s*[:：]\s*([^\n]+)/im, /total\s*amount\s*[:：]\s*([^\n]+)/i, /总金额\s*[:：]\s*([^\n]+)/i, /发票金额\s*[:：]\s*([^\n]+)/i] },
    { key: 'netWeight', label: '净重', patterns: [/net\s*weight\s*[:：]\s*([^\n]+)/i, /净重\s*[:：]\s*([^\n]+)/i] },
    { key: 'grossWeight', label: '毛重', patterns: [/gross\s*weight\s*[:：]\s*([^\n]+)/i, /毛重\s*[:：]\s*([^\n]+)/i] },
    { key: 'packages', label: '件数', patterns: [/packages\s*[:：]\s*([^\n]+)/i, /件数\s*[:：]\s*([^\n]+)/i, /箱数\s*[:：]\s*([^\n]+)/i] },
    { key: 'etd', label: '计划开船日', patterns: [/etd\s*[:：]\s*([^\n]+)/i, /开船日\s*[:：]\s*([^\n]+)/i] }
  ];

  /* ---------------- 政策知识库 ---------------- */
  D.policyCategories = ['全部', '原产地', '关税', '合规认证', '退税结汇', '监管模式', '贸易救济'];

  D.policies = [
    {
      id: 'rcep-origin', title: 'RCEP 原产地累积规则与经核准出口商制度', region: '亚太', category: '原产地',
      level: '自贸协定', effective: '2022-01-01', updated: '2026-10-28', impact: 'high',
      summary: 'RCEP 允许在 15 个成员方范围内累积原产成分，企业使用区域内中间品更容易取得原产资格并享受协定税率。',
      points: [
        '区域价值成分（RVC）可选择扣减法或累加法计算，门槛通常为 40%。',
        '经核准出口商可自行出具原产地声明，无需逐票申领原产地证书。',
        '同一批货物在不同成员方之间转关时，需保留完整的原产地证明材料链。',
        '关注各成员方关税承诺表差异，同一 HS 编码在不同国家的减让节奏可能不同。'
      ],
      applies: ['使用日韩、东盟中间品的制造企业', '对 RCEP 成员国出口的跨境电商卖家'],
      source: '海关总署 RCEP 实施公告 / 协定原产地规则章节',
      tags: ['RCEP', '原产地', '累积规则', '关税减让', 'Form RCEP']
    },
    {
      id: 'eu-cbam', title: '欧盟碳边境调节机制（CBAM）过渡期申报要求', region: '欧盟', category: '合规认证',
      level: '强制法规', effective: '2023-10-01', updated: '2026-11-05', impact: 'high',
      summary: 'CBAM 覆盖钢铁、铝、水泥、化肥、氢和电力等品类。过渡期内进口商须按季度申报隐含碳排放，未申报将影响其合规信用。',
      points: [
        '过渡期以报告义务为主，尚不需缴纳碳关税，但数据质量直接影响后续成本。',
        '申报主体为欧盟进口商，出口方需配合提供产品隐含碳排放数据。',
        '默认值与实际值申报差异较大，建议尽早建立产品级碳足迹台账。',
        '2026 年起进入实质征收阶段的政策细节需以欧盟委员会最新实施条例为准。'
      ],
      applies: ['钢铁/铝制品出口企业', '为欧盟客户供货的制造商'],
      source: '欧盟委员会 CBAM 实施条例',
      tags: ['CBAM', '碳关税', '欧盟', '碳排放', '合规']
    },
    {
      id: 'export-rebate', title: '出口退税率调整与申报流程要点', region: '中国', category: '退税结汇',
      level: '税收政策', effective: '2026-01-01', updated: '2026-10-12', impact: 'mid',
      summary: '不同 HS 编码对应 0%、9%、13% 等退税率。企业须在货物报关出口后按规定期限完成退税申报，单证不齐将影响退税。',
      points: [
        '退税申报需保证报关单、发票、收汇凭证的品名、数量、金额三流一致。',
        '跨境电商 9810 模式可按现行规定适用退税，需留存海外仓入库凭证。',
        '超期未申报可能转为免税或视同内销征税，务必关注申报期限。',
        '首次申报企业建议先完成出口退（免）税备案与分类管理评定。'
      ],
      applies: ['有出口退税需求的生产企业与外贸公司', '9810 海外仓模式卖家'],
      source: '国家税务总局出口退税相关规定',
      tags: ['出口退税', '退税申报', '三流一致', '9810']
    },
    {
      id: 'us-301', title: '美国 301 关税与加征清单适用规则', region: '美国', category: '关税',
      level: '贸易措施', effective: '2018-07-06', updated: '2026-09-30', impact: 'high',
      summary: '美国对部分中国原产商品加征 7.5%–25% 不等的附加关税，是否适用取决于 HS 编码与美国贸易代表办公室公布的清单。',
      points: [
        '需同时核对 8 位 HTSUS 编码与清单描述，仅看商品名称容易误判。',
        '首次销售价格、合理运费与保险的处理会影响完税价格。',
        '部分商品可通过申请排除程序获得临时豁免，需关注公告窗口。',
        '原产地判定采用实质性改变标准，简单组装通常不足以改变原产地。'
      ],
      applies: ['对美出口企业', '使用中国原产零部件的组装厂'],
      source: 'USTR 301 条款清单 / 美国海关 CBP 裁定',
      tags: ['301关税', '美国', 'HTSUS', '加征关税', '原产地']
    },
    {
      id: 'eu-gpsr', title: '欧盟通用产品安全法规（GPSR）合规要点', region: '欧盟', category: '合规认证',
      level: '强制法规', effective: '2024-12-13', updated: '2026-08-18', impact: 'high',
      summary: 'GPSR 要求进入欧盟市场的消费品具备可追溯的欧盟负责人信息、安全警示与召回机制，线上销售同样适用。',
      points: [
        '产品页面须展示制造商与欧盟负责人（Responsible Person）信息。',
        '需建立产品安全风险评估与事故记录机制。',
        '缺少合规信息的商品可能被平台下架或被市场监管机构要求召回。',
        '与 CE 标志要求并行适用，不能相互替代。'
      ],
      applies: ['欧盟站跨境电商卖家', '消费品出口制造商'],
      source: '欧盟通用产品安全法规 (EU) 2023/988',
      tags: ['GPSR', '欧盟', '产品安全', '责任人', '平台合规']
    },
    {
      id: 'cross-border-codes', title: '跨境电商监管代码 9610 / 9710 / 9810 差异', region: '中国', category: '监管模式',
      level: '海关监管', effective: '2020-07-01', updated: '2026-07-22', impact: 'mid',
      summary: '9610 适用于零售出口，9710 为 B2B 直接出口，9810 为出口海外仓。不同模式对应不同的报关单证、退税与结汇要求。',
      points: [
        '9610 采用清单核放、汇总申报，适合小包直邮。',
        '9710 适用于企业对企业批量出口，需传输订单等电子信息。',
        '9810 需提供海外仓备案信息与入库单，便于后续退税核查。',
        '模式选择应与物流方式、退税诉求和收汇路径匹配。'
      ],
      applies: ['跨境电商平台卖家', '外贸综合服务企业'],
      source: '海关总署跨境电商监管公告',
      tags: ['9610', '9710', '9810', '跨境电商', '海外仓']
    },
    {
      id: 'co-selfprint', title: '原产地证书自助打印与签发规范', region: '中国', category: '原产地',
      level: '业务规范', effective: '2023-03-01', updated: '2026-06-15', impact: 'mid',
      summary: '企业可通过国际贸易单一窗口自助打印原产地证书，证书须使用规定格式与防伪纸张，签章信息需与备案一致。',
      points: [
        '自助打印证书与签证机构签发证书具有同等效力。',
        '证书内容须与报关单、发票保持一致的品名、数量与金额。',
        '后发证书、重发证书需按规定标注对应字样。',
        '进口方海关可能要求提供证书电子联网核查信息。'
      ],
      applies: ['需要申请 FORM E / Form RCEP 的出口企业'],
      source: '海关总署原产地证书自助打印公告',
      tags: ['原产地证书', '自助打印', 'FORM E', '单一窗口']
    },
    {
      id: 'lithium-battery', title: '锂电池出口 UN38.3 与危包证要求', region: '全球', category: '合规认证',
      level: '运输安全', effective: '2020-01-01', updated: '2026-09-08', impact: 'high',
      summary: '锂电池及含锂电池产品出口需提供 UN38.3 测试报告、MSDS 与危险品包装证明，并按运输方式适用不同豁免条件。',
      points: [
        '空运需符合 IATA DGR 要求，部分电量区间可按 Section II 豁免。',
        '海运需提供危包证与运输鉴定报告，拼箱运输限制更多。',
        '产品包装须张贴锂电池专属标签，并标注 Wh 数值。',
        '承运人可能额外要求第三方检测机构报告，建议提前确认。'
      ],
      applies: ['含锂电池的消费电子卖家', '电动工具与储能产品出口商'],
      source: 'IATA 危险品规则 / IMDG 规则 / 海关监管要求',
      tags: ['锂电池', 'UN38.3', '危包证', 'MSDS', '空运']
    },
    {
      id: 'form-e', title: '中国—东盟自贸协定 FORM E 原产地证书申领', region: '东盟', category: '原产地',
      level: '自贸协定', effective: '2005-07-20', updated: '2026-05-30', impact: 'mid',
      summary: '对东盟出口可凭 FORM E 证书享受协定税率，证书需在出口时或规定期限内签发，并满足直接运输规则。',
      points: [
        '第三方发票（Third Party Invoice）需在证书相应栏目如实填报。',
        '经香港、澳门中转的货物需提供未再加工证明。',
        '证书品名描述应具体，避免使用笼统的“MACHINERY”类表述。',
        '退证查询是常见风险，单证一致性需重点保障。'
      ],
      applies: ['东盟市场出口企业', '经港澳中转的贸易商'],
      source: '中国—东盟自贸协定原产地规则',
      tags: ['FORM E', '东盟', '原产地', '第三方发票', '退证查询']
    },
    {
      id: 'fda-prior-notice', title: '美国 FDA 进口预申报（Prior Notice）', region: '美国', category: '合规认证',
      level: '强制法规', effective: '2003-12-12', updated: '2026-04-11', impact: 'mid',
      summary: '食品、膳食补充剂、部分医疗器械与化妆品进口美国须在到港前提交 Prior Notice，未申报可能被扣留或拒收。',
      points: [
        '空运通常需在到港前 4 小时提交，海运需提前 8 小时。',
        '申报信息须包含制造商、发货人、进口商与运输细节。',
        'FDA 可能要求企业注册并指定美国代理人。',
        '与海关 ISF 申报相互独立，不能互相替代。'
      ],
      applies: ['食品与保健品出口商', '医疗器械卖家'],
      source: '美国 FDA Prior Notice 规定',
      tags: ['FDA', 'Prior Notice', '食品', '医疗器械', '美国']
    },
    {
      id: 'eu-epr', title: '欧盟 EPR 生产者责任延伸合规', region: '欧盟', category: '合规认证',
      level: '强制法规', effective: '2022-01-01', updated: '2026-03-19', impact: 'high',
      summary: '在欧盟销售包装、电子电气设备、电池等品类需完成 EPR 注册、申报并缴纳回收费用，平台通常要求提供注册号。',
      points: [
        '德国包装法（VerpackG）需在 LUCID 注册并提交包装数量申报。',
        '法国、意大利等国要求分别注册，注册号不可跨國通用。',
        '未注册可能导致平台禁售或货物被下架。',
        '申报数量与实际销售数据偏差过大会触发稽查。'
      ],
      applies: ['欧盟站全品类卖家', '含包装的跨境直邮商家'],
      source: '欧盟及各成员国 EPR 法规',
      tags: ['EPR', '包装法', 'LUCID', '欧盟', '生产者责任']
    },
    {
      id: 'fx-declaration', title: '货物贸易外汇收支申报与贸易信贷报告', region: '中国', category: '退税结汇',
      level: '外汇管理', effective: '2012-08-01', updated: '2026-02-26', impact: 'mid',
      summary: '企业货物贸易收付汇需通过货物贸易外汇监测系统办理申报，预收、预付、延期收付款等情形需按规定进行贸易信贷报告。',
      points: [
        '收汇与报关金额长期偏离可能触发非现场核查。',
        '预收货款超过规定比例或期限的，需办理贸易信贷登记。',
        '跨境电商可使用符合条件的第三方支付机构办理收结汇。',
        '留存合同、发票、物流单据备查是应对核查的基础。'
      ],
      applies: ['有跨境收付汇需求的外贸企业', '跨境电商卖家'],
      source: '国家外汇管理局货物贸易外汇管理规定',
      tags: ['外汇申报', '贸易信贷', '收结汇', '非现场核查']
    },
    {
      id: 'saudi-saber', title: '沙特 SABER 认证与装运前检验', region: '中东', category: '合规认证',
      level: '强制认证', effective: '2019-01-01', updated: '2026-01-15', impact: 'mid',
      summary: '出口沙特的大部分消费品需通过 SABER 平台取得产品证书（PC）与批次证书（SC），否则无法清关。',
      points: [
        'PC 证书有效期通常为一年，SC 证书按批次签发。',
        '需由沙特认可的技术服务机构出具符合性评定。',
        '产品标签须包含阿拉伯语说明与制造商信息。',
        '证书信息须与商业发票、装箱单严格一致。'
      ],
      applies: ['沙特市场出口企业', '中东站电商卖家'],
      source: '沙特标准计量与质量组织 SASO / SABER 平台',
      tags: ['SABER', '沙特', 'PC', 'SC', '清关']
    },
    {
      id: 'trade-remedy', title: '反倾销与反补贴调查应对要点', region: '全球', category: '贸易救济',
      level: '贸易措施', effective: '长期有效', updated: '2025-12-20', impact: 'high',
      summary: '当出口产品被发起反倾销/反补贴调查时，企业需在法定期限内应诉并提交问卷，否则可能适用高额惩罚性税率。',
      points: [
        '关注立案公告与问卷提交截止日，逾期将按不利事实裁定。',
        '单独税率申请需证明出口经营活动独立于政府控制。',
        '完整保留成本核算、原材料采购与销售凭证。',
        '可通过价格承诺或市场多元化降低单一市场依赖。'
      ],
      applies: ['涉案产品出口企业', '行业协会与外贸综合服务平台'],
      source: 'WTO 贸易救济规则 / 各国调查机关公告',
      tags: ['反倾销', '反补贴', '应诉', '单独税率', '贸易救济']
    }
  ];

  D.policyById = function (id) {
    return D.policies.find((p) => p.id === id);
  };
})();