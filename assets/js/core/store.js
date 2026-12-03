/* ==========================================================
   看板状态总线
   把智能体的工具调用结果回写到总览：KPI / 趋势 / 构成 / 风险流
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const D = RB.data;
  const store = (RB.store = {});

  const listeners = [];
  const insights = [];
  const notes = {};
  const bumpedOnce = {};

  const SERIES_BY_MODULE = { fx: '汇率', docs: '单据', logistics: '物流', policy: '政策' };
  const MIX_BY_MODULE = { fx: '汇率波动', docs: '单据合规', logistics: '物流延误', policy: '政策变更' };

  store.subscribe = function (fn) {
    if (typeof fn === 'function') listeners.push(fn);
  };

  store.emit = function () {
    listeners.forEach((fn) => {
      try { fn(); } catch (e) { /* 单个订阅者异常不影响其他视图 */ }
    });
  };

  store.insights = function () {
    return insights.slice();
  };

  store.aiCount = function () {
    return insights.length;
  };

  store.notes = notes;

  /**
   * 记录一次智能体洞察
   * @param {{module:string, level?:string, title:string, desc?:string, key?:string, payload?:object}} item
   */
  store.record = function (item) {
    if (!item || !item.module || !item.title) return false;
    const key = item.key || (item.module + '|' + item.title);
    const existing = insights.find((i) => i.key === key);

    if (existing) {
      existing.at = new Date();
      existing.title = item.title;
      if (item.desc != null) existing.desc = item.desc;
      if (item.level) existing.level = item.level;
      store.emit();
      return false;
    }

    insights.unshift({
      id: 'ai-' + (insights.length + 1),
      key: key,
      module: item.module,
      level: item.level || 'mid',
      title: item.title,
      desc: item.desc || '',
      at: new Date(),
      payload: item.payload || null
    });
    if (insights.length > 24) insights.pop();

    /* 当日趋势点 +1 */
    const seriesName = SERIES_BY_MODULE[item.module];
    const series = D.trend.series.find((s) => s.name === seriesName);
    if (series && series.values.length) {
      const last = series.values.length - 1;
      series.values[last] = (series.values[last] || 0) + 1;
    }

    /* 风险构成 +1 */
    const mix = D.riskMix.find((m) => m.name === MIX_BY_MODULE[item.module]);
    if (mix) mix.value += 1;

    store.emit();
    return true;
  };

  /**
   * 调整 KPI 数值并写入脚注
   * @param {string} key KPI key
   * @param {number} delta 增量
   * @param {string} [note] 脚注文案
   * @param {string} [onceKey] 传入后同一 key 只生效一次
   */
  store.bumpKpi = function (key, delta, note, onceKey) {
    if (onceKey && bumpedOnce[onceKey]) {
      if (note) notes[key] = note;
      store.emit();
      return false;
    }
    if (onceKey) bumpedOnce[onceKey] = true;

    const kpi = D.kpis.find((k) => k.key === key);
    if (kpi && delta) {
      kpi.value = Math.max(0, kpi.value + delta);
      kpi.delta = (kpi.delta || 0) + delta;
    }
    if (note) notes[key] = note;
    store.emit();
    return true;
  };

  store.setNote = function (key, text) {
    if (!key) return;
    notes[key] = text;
    store.emit();
  };

  /** 供顶部状态使用：最近一次智能体活动 */
  store.lastActivity = function () {
    return insights.length ? insights[0] : null;
  };

  /** 记录知识库规模，展示在智能体头部 */
  store.kb = { custom: 0, total: 0 };
})();