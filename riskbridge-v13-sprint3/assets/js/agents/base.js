/* ==========================================================
   多智能体公共工具（业务智能体层）
   - 确定性伪随机：同一订单每次扫描结果一致，便于复现与评审
   - 统一耗时模拟：让四个智能体呈现并行扫描效果
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const agents = (RB.agents = RB.agents || {});
  const ute = (agents.util = {});

  /* FNV-1a 字符串哈希 → 0..1 */
  ute.seeded = function (seed) {
    let h = 2166136261;
    const s = String(seed || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 100000) / 100000;
  };

  ute.delay = function (ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  };

  /* 模拟并行计算耗时：260-680ms，按订单号与智能体稳定分布 */
  ute.workDelay = function (orderNo, key) {
    return 260 + Math.round(ute.seeded(orderNo + ':' + key) * 420);
  };

  ute.jitter = function (score, seed, spread) {
    const s = Number(score) || 0;
    return Math.round(U.clamp(s + (ute.seeded(seed) - 0.5) * (spread || 3), 5, 96));
  };

  ute.money = function (amount, currency) {
    const n = Number(amount) || 0;
    return (currency || 'USD') + ' ' + U.fmt.num(n, 0);
  };

  ute.top = function (arr, n) {
    return (arr || []).slice(0, n || 3);
  };

  ute.uniq = function (arr) {
    const seen = {};
    return (arr || []).filter((x) => {
      const k = typeof x === 'string' ? x : (x && (x.title || x.desc));
      if (!k || seen[k]) return false;
      seen[k] = true;
      return true;
    });
  };

  /* 统一智能体输出结构 */
  ute.result = function (agent, data) {
    return Object.assign({
      key: agent.key,
      name: agent.name,
      color: agent.color,
      score: 0,
      level: RB.scoring.level(0),
      summary: '',
      findings: [],
      actions: [],
      metrics: [],
      ms: 0
    }, data);
  };
})();