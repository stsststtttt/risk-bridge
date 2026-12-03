/* ==========================================================
   物流通关智能体
   输入：目的国、品类、金额、交期
   输出：目的国关税/扣货/认证/禁运风险分与通关建议
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const S = RB.scoring;
  const A = RB.agents;
  const ute = A.util;
  const meta = S.agentMeta('logistics');

  const CARGO_MAP = {
    '带电产品': 'battery',
    '消费电子': 'general',
    '家居用品': 'general',
    '服装鞋帽': 'general',
    '美妆个护': 'general',
    '食品接触材料': 'general',
    '机械设备': 'general',
    '汽车配件': 'general'
  };

  A.logistics = {
    key: 'logistics',
    name: meta.name,

    async scan(order) {
      const t0 = performance.now();
      await ute.delay(ute.workDelay(order.orderNo, 'logistics'));

      const country = S.country(order.buyerCountry);
      const cat = S.category(order.category);
      const amount = Number(order.amount) || 0;
      const etaDays = Number(order.etaDays) || 30;
      const mode = etaDays <= 10 ? 'air' : 'sea';

      const lg = RB.logistics.compute({
        origin: '上海港',
        dest: country.port,
        mode: mode,
        carrier: mode === 'air' ? 'sf' : 'cosco',
        cargo: CARGO_MAP[order.category] || 'general',
        value: amount / 10000,
        urgent: etaDays <= 25
      });

      /* 风险分 = 航线/港口模型 55% + 目的国合规画像 45% */
      const countryRisk = U.clamp(
        country.riskBase + country.inspect * 1.2 + country.tariff * 0.7 + cat.adj,
        5, 95
      );
      let score = lg.score * 0.55 + countryRisk * 0.45;

      /* DDP/DAP 由卖方承担目的国关税与清关，风险加权 */
      if (order.incoterm === 'DDP') score += 6;
      else if (order.incoterm === 'DAP') score += 4;
      score = ute.jitter(score, order.orderNo + ':logistics', 2);

      const dutyWan = (amount * country.tariff) / 100 / 10000;
      const findings = [
        {
          title: country.name + ' 进口关税约 ' + country.tariff + '%',
          desc: '按订单金额 ' + U.fmt.money(amount, order.currency) + ' 估算，关税及附加成本约 ' +
            U.fmt.num(dutyWan, 2) + ' 万美元。',
          level: country.tariff >= 12 ? 'high' : country.tariff >= 8 ? 'mid' : 'low'
        },
        {
          title: '扣货与认证要求',
          desc: '查验风险指数 ' + country.inspect + '/15，须准备 ' + country.cert + '；品类要求：' + cat.cert + '。',
          level: country.inspect >= 9 ? 'high' : country.inspect >= 6 ? 'mid' : 'low'
        }
      ];

      if (lg.events && lg.events.length) {
        const ev = lg.events[0];
        findings.push({
          title: ev.title,
          desc: ev.desc + '（影响：' + ev.impact + '）',
          level: ev.level === 'high' ? 'high' : 'mid'
        });
      }
      if (order.buyerCountry === '俄罗斯') {
        findings.push({
          title: '制裁与最终用户合规',
          desc: '涉俄订单需核查最终用户与物项用途，避免触碰出口管制清单。',
          level: 'high'
        });
      }

      const actions = [
        {
          title: '提前办理目的国认证',
          desc: '准备 ' + country.cert + (cat.cert ? ' 与 ' + cat.cert : '') + '，认证缺失是扣货的首要原因。',
          priority: country.inspect >= 8 ? 1 : 2
        },
        {
          title: '核算落地成本',
          desc: '将关税 ' + country.tariff + '%、增值税与清关费计入报价，避免 DDP 条款下利润倒挂。',
          priority: 2
        },
        {
          title: '配置货运险',
          desc: '按货值投保一切险' + (countryRisk >= 55 ? '，并附加战争险与罢工险' : '，可附加碰损破碎险') + '。',
          priority: 3
        }
      ];
      if (lg.advice && lg.advice.length) {
        actions.push({ title: lg.advice[0].title, desc: lg.advice[0].desc, priority: 2 });
      }

      return ute.result(A.logistics, {
        score: score,
        level: S.level(score),
        summary: country.name + '（' + lg.regionName + '）目的国风险 ' + Math.round(countryRisk) +
          '，航线模型 ' + lg.score + '，预计时效 ' + lg.etaDays + ' 天。',
        findings: findings,
        actions: actions,
        metrics: [
          { label: '目的区域', value: lg.regionName },
          { label: '进口关税', value: country.tariff + '%' },
          { label: '查验指数', value: country.inspect + '/15' },
          { label: '预计时效', value: lg.etaDays + ' 天' }
        ],
        ms: Math.round(performance.now() - t0)
      });
    }
  };
})();