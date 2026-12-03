/* ==========================================================
   政策合规智能体
   输入：目的国、品类、贸易方式
   输出：报关/退税/合规政策命中与合规风险分
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const S = RB.scoring;
  const A = RB.agents;
  const ute = A.util;
  const meta = S.agentMeta('policy');

  A.policy = {
    key: 'policy',
    name: meta.name,

    async scan(order) {
      const t0 = performance.now();
      await ute.delay(ute.workDelay(order.orderNo, 'policy'));

      const country = S.country(order.buyerCountry);
      const cat = S.category(order.category);
      const query = country.name + ' ' + order.category + ' 报关 退税 合规 认证';
      const hits = RB.policy.searchForAgent(query, 4) || [];
      const highCount = hits.filter((h) => h.impact === 'high').length;

      /* 命中越多、影响等级越高，合规风险越大 */
      let score = 24 + hits.length * 7 + highCount * 9;
      if (cat.adj >= 7) score += 8;
      if (order.incoterm === 'DDP') score += 5;
      score = ute.jitter(score, order.orderNo + ':policy', 2);

      const findings = hits.slice(0, 2).map((h) => ({
        title: h.title,
        desc: h.summary,
        level: h.impact === 'high' ? 'high' : 'mid'
      }));

      if (!findings.length) {
        findings.push({
          title: '未命中强相关政策',
          desc: '当前品类与目的国组合未检索到强制合规条目，仍建议关注目的国进口新规。',
          level: 'low'
        });
      }

      const actions = [];
      if (hits.length && hits[0].points && hits[0].points.length) {
        hits[0].points.slice(0, 2).forEach((p, idx) => {
          actions.push({ title: p, desc: '来自《' + hits[0].title + '》', priority: idx === 0 ? 1 : 2 });
        });
      }
      actions.push({
        title: '建立政策跟踪清单',
        desc: '将 ' + country.name + ' 进口合规、' + cat.cert + ' 与出口退税要求纳入月度复核。',
        priority: 3
      });
      actions.push({
        title: '核对报关与退税单证一致性',
        desc: '确保报关单、发票、收汇凭证的品名、数量、金额三流一致，避免退税受阻。',
        priority: 2
      });

      return ute.result(A.policy, {
        score: score,
        level: S.level(score),
        summary: '检索到 ' + hits.length + ' 条相关政策（高影响 ' + highCount + ' 条），' +
          (hits.length ? '重点关注《' + hits[0].title + '》。' : '暂无强制条目。'),
        findings: findings,
        actions: actions,
        metrics: [
          { label: '命中政策', value: hits.length + ' 条' },
          { label: '高影响', value: highCount + ' 条' },
          { label: '检索方式', value: 'BM25' },
          { label: '目的国', value: country.name }
        ],
        ms: Math.round(performance.now() - t0)
      });
    }
  };
})();