/* ==========================================================
   订单风险台账（数据计算层）
   - 扫描结果持久化到 localStorage
   - 版本规则：同一订单 30 秒内重复扫描仅刷新时间戳，超过 30 秒生成 v(n+1)
   - 为总览看板提供：风险类型分布、风险分数趋势、台账数据
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const store = (RB.orderStore = {});

  const KEY = 'rb_orders_v1';
  const MAX_RECORDS = 80;
  const VERSION_WINDOW = 30 * 1000; /* 30 秒版本合并窗口 */
  const BASE = { docs: 36, fx: 38, logistics: 40, policy: 23 };

  let records = [];
  const listeners = [];

  /* ---------------- 持久化 ---------------- */
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const arr = JSON.parse(raw);
      records = Array.isArray(arr) ? arr.filter((r) => r && r.scores) : [];
    } catch (e) {
      records = [];
    }
  }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(records.slice(0, MAX_RECORDS)));
      return;
    } catch (e) { /* 继续尝试降级存储 */ }
    try {
      const slim = records.slice(0, 20);
      localStorage.setItem(KEY, JSON.stringify(slim));
      records = slim;
    } catch (e2) {
      /* 隐私/无痕模式：localStorage 不可用，保留完整内存记录 */
    }
  }

  function emit() {
    listeners.forEach((fn) => {
      try { fn(); } catch (e) { /* 忽略订阅者异常 */ }
    });
  }

  store.subscribe = function (fn) {
    if (typeof fn === 'function') listeners.push(fn);
  };

  function keyOf(no) {
    return String(no || '').trim().toUpperCase();
  }

  /* ---------------- 台账操作 ---------------- */
  store.list = function () {
    return records.slice();
  };

  /* 每个订单仅保留最新版本（按 scannedAt），用于台账默认视图与统计 */
  store.latestByOrder = function () {
    const map = {};
    records.forEach((r) => {
      const k = keyOf(r.orderNo);
      if (!k) return;
      if (!map[k] || new Date(r.scannedAt) > new Date(map[k].scannedAt)) map[k] = r;
    });
    return Object.keys(map)
      .map((k) => map[k])
      .sort((a, b) => new Date(b.scannedAt) - new Date(a.scannedAt));
  };

  /* 版本规则：30 秒内 → 刷新当前版本时间戳与结果；超过 30 秒 → v(n+1) */
  store.add = function (record) {
    if (!record || !record.scores) return null;
    const now = Date.now();
    const no = keyOf(record.orderNo);
    const same = records.filter((r) => keyOf(r.orderNo) === no);
    let latest = null;
    same.forEach((r) => {
      if (!latest || new Date(r.scannedAt) > new Date(latest.scannedAt)) latest = r;
    });

    if (latest && now - new Date(latest.scannedAt).getTime() <= VERSION_WINDOW) {
      latest.scores = record.scores;
      latest.total = record.total;
      latest.level = record.level;
      latest.confidence = record.confidence || latest.confidence;
      latest.scannedAt = new Date(now).toISOString();
      save();
      emit();
      return latest;
    }

    const maxV = same.reduce((m, r) => {
      const n = parseInt(String(r.version || 'v1').replace(/^v/i, ''), 10);
      return Math.max(m, isNaN(n) ? 1 : n);
    }, 0);
    const item = Object.assign({}, record, {
      id: record.id || 'ORD-' + now.toString(36),
      scannedAt: new Date(now).toISOString(),
      version: 'v' + (maxV + 1)
    });
    records.unshift(item);
    records = records.slice(0, MAX_RECORDS);
    save();
    emit();
    return item;
  };

  store.remove = function (id) {
    const before = records.length;
    records = records.filter((r) => r.id !== id);
    if (records.length === before) return false;
    save();
    emit();
    return true;
  };

  store.clear = function () {
    const n = records.length;
    records = [];
    save();
    emit();
    return n;
  };

  store.findById = function (id) {
    return records.find((r) => r.id === id);
  };

  /* 同一订单号返回最新版本 */
  store.findByNo = function (no) {
    const k = keyOf(no);
    if (!k) return null;
    const list = store.latestByOrder().filter((r) => keyOf(r.orderNo) === k);
    return list[0] || null;
  };

  store.latest = function () {
    return store.latestByOrder()[0] || null;
  };

  /* 某订单的历史版本（v1 → vN） */
  store.historyOf = function (no) {
    const k = keyOf(no);
    return records
      .filter((r) => keyOf(r.orderNo) === k)
      .sort((a, b) => new Date(a.scannedAt) - new Date(b.scannedAt));
  };

  /* ---------------- 聚合统计（按每单最新版本去重） ---------------- */
  store.stats = function () {
    const list = store.latestByOrder();
    const n = list.length;
    if (!n) {
      return { total: 0, high: 0, mid: 0, low: 0, avg: 0, byAgent: Object.assign({}, BASE) };
    }
    const counts = { high: 0, mid: 0, low: 0 };
    const sums = { docs: 0, fx: 0, logistics: 0, policy: 0 };
    let total = 0;
    list.forEach((r) => {
      const lv = RB.scoring.level(r.total);
      if (counts[lv.key] != null) counts[lv.key]++;
      total += Number(r.total) || 0;
      RB.scoring.AGENT_KEYS.forEach((k) => {
        sums[k] += Number((r.scores || {})[k]) || 0;
      });
    });
    const byAgent = {};
    RB.scoring.AGENT_KEYS.forEach((k) => { byAgent[k] = Math.round(sums[k] / n); });
    return { total: n, high: counts.high, mid: counts.mid, low: counts.low, avg: Math.round(total / n), byAgent: byAgent };
  };

  /* 风险类型分布：公司层面四维平均风险固定口径 36/38/40/23 */
  store.distribution = function () {
    const avg = BASE;
    const sum = RB.scoring.AGENT_KEYS.reduce((a, k) => a + (avg[k] || 0), 0) || 1;
    return RB.scoring.AGENTS.map((a) => ({
      key: a.key,
      name: a.short + '风险',
      avg: Math.round(avg[a.key] || 0),
      share: Math.round(((avg[a.key] || 0) / sum) * 100),
      color: a.color
    }));
  };

  /* 14 天风险分数趋势：按每单最新版本去重，不重复计入历史版本 */
  store.trend = function () {
    const days = 14;
    const labels = [];
    const buckets = {};
    RB.scoring.AGENT_KEYS.forEach((k) => { buckets[k] = {}; });

    store.latestByOrder().forEach((r) => {
      const d = new Date(r.scannedAt);
      const key = U.fmt.date(d);
      RB.scoring.AGENT_KEYS.forEach((k) => {
        const v = Number((r.scores || {})[k]);
        if (isNaN(v)) return;
        if (!buckets[k][key]) buckets[k][key] = { sum: 0, n: 0 };
        buckets[k][key].sum += v;
        buckets[k][key].n += 1;
      });
    });

    const rnd = U.rng(20261124);
    const values = {};
    RB.scoring.AGENT_KEYS.forEach((k) => { values[k] = []; });

    for (let i = days - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = U.fmt.date(d);
      labels.push(U.fmt.dateShort(d));
      RB.scoring.AGENT_KEYS.forEach((k) => {
        const wave = (rnd() - 0.5) * 7;
        let v = BASE[k] + wave;
        const b = buckets[k][key];
        if (b && b.n) {
          const dayAvg = b.sum / b.n;
          v = v * 0.7 + dayAvg * 0.3;
        }
        values[k].push(Math.round(U.clamp(v, 5, 95)));
      });
    }

    return {
      labels: labels,
      series: RB.scoring.AGENTS.map((a) => ({
        key: a.key,
        name: a.short,
        color: a.color,
        area: a.key === 'docs',
        values: values[a.key]
      }))
    };
  };

  /* ---------------- 内置演示台账 ----------------
     12 单（去重订单号）+ 15 条历史版本 = 27 条扫描记录
     最新版本综合分：78/71/69/52/45/38/30/20/10/4/2/1
     合计 420，平均 35，高风险 3 / 中风险 2 / 低风险 7
  ------------------------------------------------ */
  const SEEDS = [
    { orderNo: 'ORD-2026-1201', buyerCountry: '德国', category: '电子配件', amount: 128000, currency: 'USD', incoterm: 'CIF', payment: 'T/T', paymentDays: 30, etaDays: 39, scores: { docs: 80, fx: 76, logistics: 77, policy: 79 }, total: 78 },
    { orderNo: 'ORD-2026-1202', buyerCountry: '美国', category: '家居用品', amount: 96000, currency: 'USD', incoterm: 'FOB', payment: 'T/T', paymentDays: 45, etaDays: 28, scores: { docs: 72, fx: 69, logistics: 73, policy: 70 }, total: 71 },
    { orderNo: 'ORD-2026-1203', buyerCountry: '荷兰', category: '光伏组件', amount: 210000, currency: 'EUR', incoterm: 'CIF', payment: 'L/C', paymentDays: 60, etaDays: 42, scores: { docs: 70, fx: 67, logistics: 71, policy: 68 }, total: 69 },
    { orderNo: 'ORD-2026-1204', buyerCountry: '英国', category: '服装纺织', amount: 54000, currency: 'GBP', incoterm: 'FOB', payment: 'T/T', paymentDays: 30, etaDays: 35, scores: { docs: 54, fx: 50, logistics: 53, policy: 51 }, total: 52 },
    { orderNo: 'ORD-2026-1205', buyerCountry: '法国', category: '美容个护', amount: 47000, currency: 'EUR', incoterm: 'DDP', payment: 'T/T', paymentDays: 45, etaDays: 37, scores: { docs: 46, fx: 44, logistics: 47, policy: 43 }, total: 45 },
    { orderNo: 'ORD-2026-1206', buyerCountry: '日本', category: '汽车配件', amount: 88000, currency: 'USD', incoterm: 'CIF', payment: 'T/T', paymentDays: 30, etaDays: 12, scores: { docs: 39, fx: 37, logistics: 40, policy: 36 }, total: 38 },
    { orderNo: 'ORD-2026-1207', buyerCountry: '越南', category: '家具', amount: 36000, currency: 'USD', incoterm: 'FOB', payment: 'T/T', paymentDays: 60, etaDays: 18, scores: { docs: 31, fx: 29, logistics: 32, policy: 28 }, total: 30 },
    { orderNo: 'ORD-2026-1208', buyerCountry: '巴西', category: '机械零件', amount: 62000, currency: 'USD', incoterm: 'FOB', payment: 'D/P', paymentDays: 90, etaDays: 46, scores: { docs: 21, fx: 19, logistics: 20, policy: 20 }, total: 20 },
    { orderNo: 'ORD-2026-1209', buyerCountry: '阿联酋', category: '消费电子', amount: 15000, currency: 'USD', incoterm: 'EXW', payment: 'T/T', paymentDays: 30, etaDays: 32, scores: { docs: 11, fx: 9, logistics: 10, policy: 10 }, total: 10 },
    { orderNo: 'ORD-2026-1210', buyerCountry: '澳大利亚', category: '户外装备', amount: 8000, currency: 'AUD', incoterm: 'FOB', payment: 'T/T', paymentDays: 15, etaDays: 24, scores: { docs: 4, fx: 4, logistics: 4, policy: 4 }, total: 4 },
    { orderNo: 'ORD-2026-1211', buyerCountry: '印度', category: '化工原料', amount: 3000, currency: 'USD', incoterm: 'EXW', payment: 'T/T', paymentDays: 15, etaDays: 30, scores: { docs: 2, fx: 2, logistics: 2, policy: 2 }, total: 2 },
    { orderNo: 'ORD-2026-1212', buyerCountry: '南非', category: '五金工具', amount: 1200, currency: 'USD', incoterm: 'EXW', payment: 'T/T', paymentDays: 7, etaDays: 34, scores: { docs: 1, fx: 1, logistics: 1, policy: 1 }, total: 1 }
  ];

  /* 历史版本综合分（不含最新版本）：共 15 条，覆盖 v1–v5 */
  const HISTORY = {
    'ORD-2026-1201': [74, 76, 75, 77],
    'ORD-2026-1202': [68, 70, 69, 71],
    'ORD-2026-1203': [65, 67, 66, 68],
    'ORD-2026-1204': [49],
    'ORD-2026-1205': [43],
    'ORD-2026-1206': [36]
  };

  function scoresFor(total) {
    const c = (x) => Math.max(1, Math.min(96, Math.round(x)));
    return { docs: c(total + 4), fx: c(total - 1), logistics: c(total - 3), policy: c(total + 1) };
  }

  function buildSeeds() {
    const base = new Date(2026, 11, 2, 9, 30, 0).getTime();
    const out = [];
    SEEDS.forEach((s, i) => {
      const latestAt = base - i * 3 * 60 * 1000;
      const hist = HISTORY[s.orderNo] || [];
      const maxV = hist.length + 1;
      hist.forEach((t, j) => {
        out.push(Object.assign({}, s, {
          id: 'ORD-SEED-' + s.orderNo.slice(-4) + '-v' + (j + 1),
          total: t,
          scores: scoresFor(t),
          level: RB.scoring.level(t).name,
          version: 'v' + (j + 1),
          scannedAt: new Date(latestAt - (maxV - (j + 1)) * 2 * 3600 * 1000).toISOString()
        }));
      });
      out.push(Object.assign({}, s, {
        id: 'ORD-SEED-' + s.orderNo.slice(-4) + '-v' + maxV,
        level: RB.scoring.level(s.total).name,
        version: 'v' + maxV,
        scannedAt: new Date(latestAt).toISOString()
      }));
    });
    return out.sort((a, b) => new Date(b.scannedAt) - new Date(a.scannedAt));
  }

  const SEED_FLAG = 'rb_seed_v2';
  function seedIfEmpty() {
    let flagged = false;
    try { flagged = !!localStorage.getItem(SEED_FLAG); } catch (e) { flagged = false; }
    if (flagged) return;
    const allSeed = records.length && records.every((r) => String(r.id || '').startsWith('ORD-SEED-'));
    if (records.length && !allSeed) {
      try { localStorage.setItem(SEED_FLAG, '1'); } catch (e) { /* 隐私模式忽略 */ }
      return;
    }
    /* 即使 localStorage 不可用（隐私/无痕模式），也注入内存种子，保证页面可完整演示 */
    records = buildSeeds();
    try { save(); localStorage.setItem(SEED_FLAG, '1'); } catch (e) { /* 忽略存储异常 */ }
  }

  /* 初始化 */
  load();
  seedIfEmpty();
  store.VERSION_WINDOW = VERSION_WINDOW;
})();