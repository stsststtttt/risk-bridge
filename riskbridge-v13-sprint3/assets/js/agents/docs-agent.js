/* ==========================================================
   单据核验智能体
   输入：PO/CI 单据文本 + 订单条款
   输出：单据风险分、字段/条款问题、整改建议
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const S = RB.scoring;
  const A = RB.agents;
  const ute = A.util;
  const meta = S.agentMeta('docs');

  function buildText(order) {
    if (order.docText && order.docText.trim().length > 20) return order.docText;
    const today = U.fmt.date(new Date());
    const country = S.country(order.buyerCountry);
    const unit = Math.round((Number(order.amount) / 1000) * 100) / 100;
    return [
      'COMMERCIAL INVOICE',
      'Invoice No.: ' + (order.orderNo || 'PO-DRAFT-001'),
      'Invoice Date: ' + today,
      'Buyer: ' + country.name + ' Buyer Co., Ltd.',
      'Currency: ' + order.currency,
      'Port of Discharge: ' + country.port,
      'Trade Terms: ' + order.incoterm + ' ' + country.name,
      'Description: ' + order.category,
      'Quantity: 1000 PCS',
      'Unit Price: ' + order.currency + ' ' + unit,
      'Amount: ' + order.currency + ' ' + U.fmt.num(order.amount, 2),
      'Country of Origin: China',
      'Net Weight: 800 KGS',
      'Gross Weight: 900 KGS',
      'ETD: ' + today,
      'Freight: ' + order.currency + ' 1,200.00',
      'Insurance: ' + order.currency + ' 240.00'
    ].join('\n');
  }

  A.docs = {
    key: 'docs',
    name: meta.name,

    async scan(order) {
      const t0 = performance.now();
      await ute.delay(ute.workDelay(order.orderNo, 'docs'));

      const text = buildText(order);
      const res = RB.docs.validate(text);
      const inc = S.incoterm(order.incoterm);
      const pay = S.payment(order.payment);

      /* 风险分 = 合规缺陷 64% + 贸易术语 16% + 付款方式 20% */
      const baseRisk = 100 - res.score;
      const termRisk = U.clamp(inc.adj * 2.6, 0, 100);
      const payRisk = U.clamp(pay.adj * 2.2, 0, 100);
      let score = baseRisk * 0.64 + termRisk * 0.16 + payRisk * 0.20;
      score = ute.jitter(score, order.orderNo + ':docs', 2);

      const findings = res.issues.slice(0, 4).map((i) => ({
        title: i.title,
        desc: i.desc,
        level: i.sev === 'high' ? 'high' : i.sev === 'mid' ? 'mid' : 'low'
      }));

      if (inc.adj >= 6) {
        findings.push({
          title: '贸易术语风险：' + inc.code,
          desc: inc.note,
          level: inc.adj >= 10 ? 'high' : 'mid'
        });
      }
      if (pay.adj >= 8) {
        findings.push({
          title: '结算方式风险：' + pay.code,
          desc: pay.note,
          level: pay.adj >= 14 ? 'high' : 'mid'
        });
      }

      const actions = [];
      res.issues.slice(0, 3).forEach((i, idx) => {
        actions.push({ title: i.fix, desc: i.title + '（规则 ' + i.rule + '）', priority: idx === 0 ? 1 : 2 });
      });
      actions.push({
        title: '出运前执行双人复核',
        desc: '重点核对 HS 编码位数、金额勾稽与币种一致性，留存复核记录。',
        priority: 2
      });
      if (pay.adj >= 8) {
        actions.push({
          title: '优化结算方式',
          desc: '建议将 ' + pay.code + ' 调整为「预付款 + T/T 尾款」，或投保出口信用险。',
          priority: 1
        });
      }
      if (inc.adj >= 8) {
        actions.push({
          title: '调整贸易术语',
          desc: inc.code + ' 下卖方责任较重，建议改为 CIF/FOB 并在合同中明确费用分担。',
          priority: 2
        });
      }

      const severe = res.counts.high;
      return ute.result(A.docs, {
        score: score,
        level: S.level(score),
        summary: '合规分 ' + res.score + '，发现 ' + res.issues.length + ' 项问题（严重 ' +
          severe + '），' + inc.code + '/' + pay.code + ' 条款风险' +
          (inc.adj + pay.adj >= 14 ? '偏高' : '可控'),
        findings: findings,
        actions: actions,
        metrics: [
          { label: '合规分', value: String(res.score) },
          { label: '问题数', value: res.issues.length + ' 项' },
          { label: '贸易术语', value: inc.code },
          { label: '结算方式', value: pay.code }
        ],
        ms: Math.round(performance.now() - t0)
      });
    }
  };
})();