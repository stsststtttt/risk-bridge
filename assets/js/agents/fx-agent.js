/* ==========================================================
   汇率研判智能体
   输入：订单币种、金额、结算周期
   输出：汇率波动风险分、备货节奏与结汇方案
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const S = RB.scoring;
  const D = RB.data;
  const A = RB.agents;
  const ute = A.util;
  const meta = S.agentMeta('fx');

  A.fx = {
    key: 'fx',
    name: meta.name,

    async scan(order) {
      const t0 = performance.now();
      await ute.delay(ute.workDelay(order.orderNo, 'fx'));

      const pairCode = S.pairOf(order.currency);
      const days = Math.max(7, Number(order.paymentDays) || 30);

      /* 人民币计价：无汇兑敞口 */
      if (!pairCode) {
        const score = ute.jitter(12, order.orderNo + ':fx', 3);
        return ute.result(A.fx, {
          score: score,
          level: S.level(score),
          summary: '订单以人民币计价，无直接汇兑敞口；建议保持本币结算并关注客户所在国外汇管制。',
          findings: [{ title: '本币结算', desc: '无需结售汇，汇率风险主要转移至买方。', level: 'low' }],
          actions: [
            { title: '维持人民币计价', desc: '在合同中明确汇率波动由买方承担，锁定期望利润率。', priority: 3 }
          ],
          metrics: [
            { label: '结算币种', value: order.currency },
            { label: '汇兑敞口', value: '无' },
            { label: '结算周期', value: days + ' 天' }
          ],
          ms: Math.round(performance.now() - t0)
        });
      }

      const st = D.stats(D.pairByCode(pairCode).series, 30);
      const amount = Number(order.amount) || 0;

      /* 波动风险 45 + 趋势风险 30 + 敞口规模 15 + 账期 10 */
      const volRisk = U.clamp(st.vol * 3.2, 0, 45);
      const trendRisk = U.clamp(Math.abs(st.chg) * 6.5, 0, 30);
      const expRisk = amount >= 100000 ? 15 : amount >= 50000 ? 11 : amount >= 20000 ? 7 : 4;
      const termRisk = days > 60 ? 10 : days > 30 ? 7 : 4;

      let score = volRisk + trendRisk + expRisk + termRisk;
      score = ute.jitter(score, order.orderNo + ':fx', 2);

      const dir = st.chg < 0 ? '人民币相对走强，出口收汇折算减少' : '人民币相对走弱，出口收汇折算增加';
      const lossWan = Math.abs(st.chg) / 100 * (amount / 10000) * st.last;

      const findings = [
        {
          title: pairCode + ' 30 日 ' + U.fmt.pct(st.chg),
          desc: dir + '，年化波动率 ' + U.fmt.num(st.vol, 1) + '%。',
          level: Math.abs(st.chg) > 2 || st.vol > 8 ? 'high' : Math.abs(st.chg) > 1 ? 'mid' : 'low'
        },
        {
          title: '汇兑敞口 ' + order.currency + ' ' + U.fmt.num(amount, 0),
          desc: '按当前波动估算，' + days + ' 天内潜在汇兑影响约 ' + U.fmt.num(lossWan, 1) + ' 万元人民币。',
          level: amount >= 50000 ? 'mid' : 'low'
        }
      ];

      const actions = [
        {
          title: '分批备货 + 分批结汇',
          desc: st.chg < 0
            ? '人民币走强阶段建议将大单拆为 2–3 批出运，每批结汇间隔 7–10 天，平滑成交价。'
            : '人民币走弱阶段可适度提前备货与结汇，锁定当前较优汇率。',
          priority: 1
        },
        {
          title: '锁定 ' + (st.vol > 8 ? '40%–50%' : '30%–40%') + ' 远期结汇',
          desc: '与银行签订 ' + Math.max(30, days) + ' 天远期合约，覆盖主要敞口。',
          priority: 2
        },
        {
          title: '报价条款加入汇率调整机制',
          desc: '在合同中约定汇率波动超过 ±2% 时重新议价，转移部分风险。',
          priority: 3
        }
      ];

      return ute.result(A.fx, {
        score: score,
        level: S.level(score),
        summary: pairCode + ' 30 日 ' + U.fmt.pct(st.chg) + '，年化波动率 ' + U.fmt.num(st.vol, 1) +
          '%，' + days + ' 天敞口约 ' + U.fmt.num(lossWan, 1) + ' 万元人民币。',
        findings: findings,
        actions: actions,
        metrics: [
          { label: '汇率', value: st.last.toFixed(4) },
          { label: '30 日变动', value: U.fmt.pct(st.chg) },
          { label: '年化波动', value: U.fmt.num(st.vol, 1) + '%' },
          { label: '敞口周期', value: days + ' 天' }
        ],
        ms: Math.round(performance.now() - t0)
      });
    }
  };
})();