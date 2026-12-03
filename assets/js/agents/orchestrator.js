/* ==========================================================
   多智能体编排器（业务智能体层）
   - 四个子智能体并行扫描
   - 订单业务校验（金额上限 / 账期交期 / EXW+赊销 / DDP / 金额冲突）
   - 按权重 × 置信度归一后汇总为订单综合风险分
   - 汇总处置方案并写入台账
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const S = RB.scoring;
  const ute = RB.agents.util;
  const orch = (RB.orchestrator = {});

  const AGENT_KEYS = ['docs', 'fx', 'logistics', 'policy'];
  const CREDIT_PAYMENTS = ['O/A 赊销', 'D/A', 'D/P'];

  function normalize(input) {
    const o = Object.assign(S.blankOrder(), input || {});
    o.amount = Math.max(1, Number(o.amount) || 1);
    o.paymentDays = Math.max(1, Number(o.paymentDays) || 30);
    o.etaDays = Math.max(1, Number(o.etaDays) || 30);
    return o;
  }

  /* 从单据文本中解析金额（用于订单/单据一致性校验） */
  function parseDocAmount(text) {
    const re = /(?:total\s*amount|invoice\s*amount|total|amount|总金额|发票金额|金额)\s*[:：]?\s*(?:USD|EUR|CNY|GBP|JPY|AUD)?\s*([0-9][0-9,.]*)/i;
    const m = String(text || '').match(re);
    if (!m) return null;
    const v = Number(String(m[1]).replace(/,/g, ''));
    return isNaN(v) ? null : v;
  }

  /* 订单业务校验：返回命中的业务规则（不直接改写智能体评分） */
  orch.businessCheck = function (order) {
    const o = order || {};
    const out = [];
    if (Number(o.amount) > 1000000) {
      out.push({ rule: 'B1', level: 'high', title: '订单金额超过 100 万美元上限', desc: '大额订单建议拆分批次、增加信用保险或要求预付款。' });
    }
    if (Number(o.paymentDays) > Number(o.etaDays) + 30) {
      out.push({ rule: 'B2', level: 'mid', title: '账期明显长于交期', desc: '结算周期 ' + o.paymentDays + ' 天，计划交期 ' + o.etaDays + ' 天，资金回笼晚于交付节点。' });
    }
    if (String(o.incoterm) === 'EXW' && CREDIT_PAYMENTS.some((p) => String(o.payment || '').indexOf(p) >= 0)) {
      out.push({ rule: 'B3', level: 'high', title: 'EXW + 赊销组合风险', desc: '工厂交货叠加赊销结算，卖方对运输与货款的控制力最弱。' });
    }
    if (String(o.incoterm) === 'DDP') {
      out.push({ rule: 'B4', level: 'mid', title: 'DDP 项下卖方承担目的国关税', desc: '报价需计入目的国关税、VAT 与清关成本，避免利润被侵蚀。' });
    }
    const docAmt = parseDocAmount(o.docText);
    if (docAmt != null && Number(o.amount) > 0) {
      const diff = Math.abs(docAmt - Number(o.amount)) / Number(o.amount);
      if (diff > 0.05) {
        out.push({
          rule: 'B5', level: 'high', title: '订单金额与单据金额冲突',
          desc: '订单金额 ' + o.amount + '，单据金额 ' + docAmt + '，差异 ' + Math.round(diff * 100) + '%。'
        });
      }
    }
    return out;
  };

  function mergeActions(results) {
    const all = [];
    results.forEach((r) => {
      (r.actions || []).forEach((a) => {
        all.push({
          title: a.title,
          desc: a.desc,
          priority: a.priority || 3,
          agent: r.name,
          color: r.color
        });
      });
    });
    all.sort((x, y) => x.priority - y.priority);
    return ute.uniq(all).slice(0, 6);
  }

  /**
   * 执行多智能体并行扫描
   * @param {object} input 订单信息
   * @param {function} [onProgress] 每个子智能体完成时回调
   */
  orch.scan = async function (input, onProgress) {
    const order = normalize(input);
    const started = performance.now();
    const agents = AGENT_KEYS.map((k) => RB.agents[k]);

    const results = await Promise.all(agents.map((a) =>
      a.scan(order)
        .then((r) => {
          if (onProgress) onProgress(r);
          return r;
        })
        .catch((err) => {
          const fb = ute.result(a, {
            score: 55,
            level: S.level(55),
            summary: '扫描异常，已启用兜底评分',
            findings: [{ title: '智能体异常', desc: String((err && err.message) || err), level: 'mid' }],
            actions: [],
            metrics: [],
            ms: 0,
            confidence: 0.6
          });
          if (onProgress) onProgress(fb);
          return fb;
        })
    ));

    const scores = {};
    results.forEach((r) => { scores[r.key] = r.score; });

    const confidence = S.confidence(order);
    const eff = S.effectiveWeights(confidence);
    const total = S.compositeConf(scores, confidence);
    const level = S.level(total);

    const contributions = S.AGENTS.map((a) => {
      const w = eff[a.key] || 0;
      return {
        key: a.key,
        name: a.short,
        color: a.color,
        weight: w,
        confidence: confidence[a.key],
        score: scores[a.key] == null ? null : Math.round(scores[a.key]),
        contribution: scores[a.key] == null ? 0 : Math.round(scores[a.key] * w * 10) / 10
      };
    });

    return {
      order: order,
      results: results,
      scores: scores,
      total: total,
      level: level,
      contributions: contributions,
      confidence: confidence,
      effectiveWeights: eff,
      business: orch.businessCheck(order),
      actions: mergeActions(results),
      scannedAt: new Date().toISOString(),
      ms: Math.round(performance.now() - started)
    };
  };

  /* 转换为台账记录 */
  orch.toRecord = function (scan) {
    const o = scan.order;
    return {
      id: 'ORD-' + Date.now().toString(36) + '-' + Math.floor(ute.seeded(o.orderNo + Date.now()) * 1000),
      orderNo: o.orderNo || '未命名订单',
      buyerCountry: o.buyerCountry,
      category: o.category,
      amount: Number(o.amount),
      currency: o.currency,
      incoterm: o.incoterm,
      payment: o.payment,
      paymentDays: o.paymentDays,
      etaDays: o.etaDays,
      /* 保留单据文本，保证从台账重新扫描时单据核验结果一致 */
      docText: String(o.docText || '').slice(0, 4000),
      scores: scan.scores,
      total: scan.total,
      level: scan.level.name,
      confidence: scan.confidence,
      business: scan.business || [],
      scannedAt: scan.scannedAt
    };
  };

  orch.save = function (scan) {
    return RB.orderStore.add(orch.toRecord(scan));
  };

  /* 从台账记录还原展示结构（明细可从台账重新扫描） */
  orch.fromRecord = function (record) {
    if (!record) return null;
    const confidence = record.confidence || { docs: 1, fx: 1, logistics: 1, policy: 1 };
    const eff = S.effectiveWeights(confidence);
    return {
      order: Object.assign(S.blankOrder(), {
        orderNo: record.orderNo,
        buyerCountry: record.buyerCountry,
        category: record.category,
        amount: record.amount,
        currency: record.currency,
        incoterm: record.incoterm,
        payment: record.payment,
        paymentDays: record.paymentDays,
        etaDays: record.etaDays,
        docText: record.docText || ''
      }),
      scores: record.scores,
      total: record.total,
      level: S.level(record.total),
      contributions: S.AGENTS.map((a) => ({
        key: a.key,
        name: a.short,
        color: a.color,
        weight: eff[a.key],
        confidence: confidence[a.key],
        score: record.scores[a.key],
        contribution: Math.round((record.scores[a.key] || 0) * eff[a.key] * 10) / 10
      })),
      confidence: confidence,
      effectiveWeights: eff,
      business: record.business || [],
      actions: [],
      results: [],
      scannedAt: record.scannedAt,
      version: record.version,
      fromRecord: true
    };
  };
})();