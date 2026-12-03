/* ==========================================================
   外贸政策知识库模块
   BM25 检索 + 分类筛选 + 可溯源详情
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const D = RB.data;
  const policy = (RB.policy = {});

  const state = (policy.state = { category: '全部', query: '', activeId: '' });

  const STOP = ('的 了 和 与 在 是 对 及 或 有 我 你 他 它 这 那 个 中 上 下 吗 呢 请 如何 怎么 什么 哪些 一个 可以 需要 是否 以及 进行 相关 关于 情况 问题')
    .split(' ');

  const IMPACT = {
    high: { label: '高影响', cls: 'chip--danger' },
    mid: { label: '中影响', cls: 'chip--warn' }
  };

  /* ---------------- 分词 ---------------- */
  function tokenize(str) {
    const s = String(str || '')
      .toLowerCase()
      .replace(/[，。；：、（）()【】\[\]《》""''？！!?.,;:·\-_/\s]+/g, ' ');
    const tokens = [];
    const en = s.match(/[a-z0-9]{2,}/g) || [];
    en.forEach((w) => tokens.push(w));
    const cnSegs = s.match(/[\u4e00-\u9fa5]+/g) || [];
    cnSegs.forEach((seg) => {
      if (seg.length === 1) { tokens.push(seg); return; }
      for (let i = 0; i < seg.length - 1; i++) tokens.push(seg.slice(i, i + 2));
    });
    return tokens.filter((t) => t && STOP.indexOf(t) === -1);
  }

  function docText(p) {
    return [p.title, p.summary, p.region, p.category, p.level, p.tags.join(' '),
      p.points.join(' '), p.applies.join(' '), p.source].join(' ');
  }

  function allPolicies() {
    return RB.knowledge ? RB.knowledge.all() : D.policies;
  }

  policy.get = function (id) {
    return allPolicies().find((p) => p.id === id);
  };

  policy.invalidate = function () {
    index = null;
  };

  function buildIndex() {
    const docs = allPolicies().map((p) => {
      const tokens = tokenize(docText(p));
      const tf = {};
      tokens.forEach((t) => { tf[t] = (tf[t] || 0) + 1; });
      return { p: p, tokens: tokens, tf: tf, dl: tokens.length };
    });
    const df = {};
    docs.forEach((d) => {
      Object.keys(d.tf).forEach((t) => { df[t] = (df[t] || 0) + 1; });
    });
    const avgdl = docs.reduce((a, d) => a + d.dl, 0) / docs.length;
    return { docs: docs, df: df, avgdl: avgdl, N: docs.length };
  }

  let index = null;

  /* 英文/数字按整词匹配，避免 "not" 误命中 "notice"；中文仍按子串匹配 */
  function containsToken(haystack, token) {
    if (!token) return false;
    if (/^[a-z0-9]+$/.test(token)) {
      return new RegExp('(^|[^a-z0-9])' + token + '([^a-z0-9]|$)').test(haystack);
    }
    return haystack.indexOf(token) !== -1;
  }

  function bm25(query, limit) {
    if (!index) index = buildIndex();
    const qTokens = Array.from(new Set(tokenize(query)));
    if (!qTokens.length) return [];
    const k1 = 1.4, b = 0.72;
    const scored = index.docs.map((d) => {
      let score = 0;
      qTokens.forEach((t) => {
        const tfv = d.tf[t];
        if (!tfv) return;
        const dfv = index.df[t] || 0.5;
        const idf = Math.log(1 + (index.N - dfv + 0.5) / (dfv + 0.5));
        score += idf * ((tfv * (k1 + 1)) / (tfv + k1 * (1 - b + (b * d.dl) / index.avgdl)));
      });
      const titleLow = d.p.title.toLowerCase();
      const tagsLow = d.p.tags.join(' ').toLowerCase();
      qTokens.forEach((t) => {
        if (containsToken(titleLow, t)) score += 1.4;
        if (containsToken(tagsLow, t)) score += 1.0;
      });
      return { policy: d.p, score: score };
    }).filter((x) => x.score > 0.4);
    scored.sort((a, b2) => b2.score - a.score);
    return scored.slice(0, limit || 6);
  }

  policy.search = function (query, opts) {
    const o = opts || {};
    const cat = o.category && o.category !== '全部' ? o.category : null;
    const q = query && query.trim();
    /* 有查询词但无命中时返回空结果，避免把全量条目误当作匹配项 */
    let results = q ? bm25(query, o.limit || 8) : allPolicies().map((p) => ({ policy: p, score: 0 }));
    if (cat) results = results.filter((r) => r.policy.category === cat);
    return results;
  };

  /* ---------------- 渲染 ---------------- */
  function renderCats() {
    const host = U.$('#policyCats');
    if (!host) return;
    const cats = D.policyCategories.slice();
    if (RB.knowledge && RB.knowledge.count() > 0 && cats.indexOf('自定义') === -1) cats.push('自定义');
    host.innerHTML = cats.map((c) =>
      '<button class="cat-chip' + (c === state.category ? ' is-active' : '') + '" data-cat="' + c + '">' + c + '</button>'
    ).join('');
  }

  function renderList(results, query) {
    const host = U.$('#policyList');
    if (!host) return;
    if (!results.length) {
      host.innerHTML = '<div class="card"><div class="empty-state"><svg viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="1.5"/><path d="m16 16 4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg><p>未找到匹配条目，试试「原产地」「退税」「CBAM」等关键词</p></div></div>';
      return;
    }
    host.innerHTML = results.map(({ policy: p, score }) => {
      const im = IMPACT[p.impact] || IMPACT.mid;
      const active = p.id === state.activeId ? ' is-active' : '';
      return '<button class="policy-item' + active + '" data-id="' + p.id + '">' +
        '<div class="pi-top"><span class="chip chip--soft">' + p.category + '</span>' +
        (p.custom ? '<span class="chip chip--ai">自定义</span>' : '') +
        '<span class="chip ' + im.cls + '">' + im.label + '</span>' +
        '<span class="chip">' + p.region + '</span></div>' +
        '<div class="pi-title">' + U.escape(p.title) + '</div>' +
        '<div class="pi-sum">' + U.escape(p.summary) + '</div>' +
        '<div class="pi-meta"><em>生效 ' + p.effective + '</em><em>更新 ' + p.updated + '</em>' +
        (score > 0 ? '<span class="pi-score">匹配度 ' + score.toFixed(1) + '</span>' : '') +
        '</div></button>';
    }).join('');
  }

  const DETAIL_EMPTY =
    '<div class="empty-state empty-state--tall">' +
    '<svg viewBox="0 0 24 24" fill="none"><path d="M5 4.5h11a2 2 0 0 1 2 2v13H7a2 2 0 0 1-2-2V4.5Z" stroke="currentColor" stroke-width="1.5"/><path d="M9 9h6M9 12.5h6M9 16h3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>' +
    '<p>未找到匹配的政策条目，请调整关键词或分类后重试</p></div>';

  function renderDetail(id) {
    const host = U.$('#policyDetail');
    if (!host) return;
    const p = policy.get(id);
    if (!p) return;
    state.activeId = id;
    const im = IMPACT[p.impact] || IMPACT.mid;
    host.innerHTML =
      '<div class="pd-head"><h2>' + U.escape(p.title) + '</h2>' +
      '<div class="pd-tags"><span class="chip chip--soft">' + p.category + '</span>' +
      '<span class="chip ' + im.cls + '">' + im.label + '</span>' +
      '<span class="chip">' + p.region + '</span>' +
      '<span class="chip">' + p.level + '</span></div></div>' +
      '<div class="pd-section"><h3>政策摘要</h3><p>' + U.escape(p.summary) + '</p></div>' +
      '<div class="pd-section"><h3>核心要点</h3><ul>' +
      p.points.map((pt) => '<li>' + U.escape(pt) + '</li>').join('') + '</ul></div>' +
      '<div class="pd-section"><h3>适用主体</h3><ul>' +
      p.applies.map((a) => '<li>' + U.escape(a) + '</li>').join('') + '</ul></div>' +
      '<div class="pd-section"><h3>时间信息</h3>' +
      '<div class="pd-blockquote">生效日期：' + p.effective + ' · 最近更新：' + p.updated + '</div></div>' +
      '<div class="pd-source"><svg viewBox="0 0 24 24" fill="none"><path d="M6 3.5h8l4.5 4.5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8.5 13h7M8.5 16.5h4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' +
      '<span>来源：' + U.escape(p.source) + (p.custom ? '（自定义知识库条目，请核对原文）' : '（演示知识库，实务请以官方最新文件为准）') + '</span></div>' +
      '<div class="pd-actions">' +
      '<button class="btn btn-primary" data-ask-policy="' + p.id + '">让 AI 解读影响</button>' +
      '<button class="btn btn-ghost" data-goto-policy-search="' + U.escape((p.tags && p.tags[0]) || p.category) + '">检索同类政策</button>' +
      (p.custom ? '<button class="btn btn-ghost" data-remove-policy="' + p.id + '">移除该条目</button>' : '') +
      '</div>';
    host.querySelector('[data-ask-policy]').addEventListener('click', () => {
      RB.agent.ask('请解读政策《' + p.title + '》，说明对我司出口业务的具体影响、需要准备的材料和操作步骤。', { autoSend: true });
    });
    host.querySelector('[data-goto-policy-search]').addEventListener('click', (e) => {
      const q = e.currentTarget.getAttribute('data-goto-policy-search');
      const input = U.$('#policySearch');
      if (input) input.value = q;
      state.query = q;
      update();
    });
    const removeBtn = host.querySelector('[data-remove-policy]');
    if (removeBtn) {
      removeBtn.addEventListener('click', () => {
        if (!RB.knowledge || !RB.knowledge.remove(id)) return;
        policy.invalidate();
        renderCats();
        const next = allPolicies()[0];
        state.activeId = next ? next.id : '';
        update();
        if (state.activeId) renderDetail(state.activeId);
        U.toast('已移除该自定义条目，内置政策不受影响', 'info');
        if (RB.panel && RB.panel.syncStatus) RB.panel.syncStatus();
      });
    }
  }

  function update() {
    const results = policy.search(state.query, { category: state.category, limit: 8 });
    if (state.query && results.length && state.activeId !== results[0].policy.id) {
      /* 首次检索自动选中最佳匹配 */
      if (!results.some((r) => r.policy.id === state.activeId)) {
        renderList(results, state.query);
        renderDetail(results[0].policy.id);
        return;
      }
    }
    renderList(results, state.query);
    if (!results.length) {
      state.activeId = '';
      const host = U.$('#policyDetail');
      if (host) host.innerHTML = DETAIL_EMPTY;
      return;
    }
    if (!state.activeId) {
      renderDetail(results[0].policy.id);
    }
  }

  policy.pick = function (id) {
    RB.app.go('policy');
    return U.nextFrame().then(() => {
      state.activeId = id;
      state.query = '';
      const input = U.$('#policySearch');
      if (input) input.value = '';
      update();
      renderDetail(id);
      highlightActive(id);
    });
  };

  policy.focus = function (id) {
    if (!policy.get(id)) return false;
    state.activeId = id;
    renderList(policy.search(state.query, { category: state.category, limit: 8 }), state.query);
    renderDetail(id);
    highlightActive(id);
    return true;
  };

  function highlightActive(id) {
    U.$$('.policy-item').forEach((n) => n.classList.toggle('is-active', n.getAttribute('data-id') === id));
  }

  function similarity(score) {
    const s = Number(score) || 0;
    if (s <= 0) return 0;
    return Math.round(Math.min(0.98, s / (s + 1.5)) * 100) / 100;
  }

  policy.searchForAgent = function (query, limit) {
    return policy.search(query, { limit: limit || 4 }).map(({ policy: p, score }) => ({
      id: p.id, title: p.title, region: p.region, category: p.category,
      impact: p.impact, summary: p.summary, points: p.points,
      source: p.source, effective: p.effective, custom: !!p.custom, score: score,
      similarity: similarity(score)
    }));
  };

  /* 高亮 query 关键词（先转义，再替换为 mark） */
  function highlightText(text, query) {
    let html = U.escape(text == null ? '' : String(text));
    const tokens = String(query || '').toLowerCase().split(/[\s，,。.；;、/]+/).filter((t) => t.length >= 2);
    tokens.slice(0, 8).forEach((t) => {
      const safe = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      try { html = html.replace(new RegExp('(' + safe + ')', 'gi'), '<mark>$1</mark>'); } catch (e) { /* ignore */ }
    });
    return html;
  }

  /* 政策原文弹窗（回答引用「查看原文」入口） */
  policy.openSource = function (id, query) {
    const p = allPolicies().find((x) => x.id === id);
    if (!p) { U.toast('未找到该政策原文', 'warn'); return; }
    const old = U.$('#policySourceModal');
    if (old) old.remove();
    const modal = document.createElement('div');
    modal.className = 'modal-backdrop';
    modal.id = 'policySourceModal';
    modal.innerHTML = '<div class="modal modal--wide" role="dialog" aria-modal="true" aria-labelledby="psTitle">' +
      '<header class="modal-head"><div><h2 id="psTitle">' + U.escape(p.title) + '</h2>' +
      '<p>' + U.escape(p.region) + ' · ' + U.escape(p.category) + ' · 生效 ' + U.escape(p.effective) + '</p></div>' +
      '<button class="icon-btn" data-ps-close aria-label="关闭原文"><span aria-hidden="true">✕</span></button></header>' +
      '<div class="modal-body"><p class="ps-summary">' + highlightText(p.summary, query) + '</p>' +
      '<h3 class="ps-h">原文要点</h3><ul class="ps-points">' +
      (p.points || []).map((pt) => '<li>' + highlightText(pt, query) + '</li>').join('') + '</ul>' +
      '<p class="ps-source">依据来源：' + U.escape(p.source || '演示知识库') + '</p></div>' +
      '<footer class="modal-foot"><span class="ps-note">知识库为演示数据，实务请核对官方最新文件</span>' +
      '<button class="btn btn-primary" data-ps-close>关闭</button></footer></div>';
    document.body.appendChild(modal);
    modal.querySelectorAll('[data-ps-close]').forEach((b) => b.addEventListener('click', () => modal.remove()));
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  };

  /* ---------------- 初始化 ---------------- */
  policy.init = function () {
    if (!U.$('#view-policy')) return;
    renderCats();

    const input = U.$('#policySearch');
    const searchBtn = U.$('#policySearchBtn');

    function doSearch() {
      state.query = input ? input.value.trim() : '';
      if (state.query) {
        const results = policy.search(state.query, { category: state.category, limit: 8 });
        if (results.length) {
          state.activeId = results[0].policy.id;
          renderList(results, state.query);
          renderDetail(results[0].policy.id);
          return;
        }
      }
      update();
    }

    if (searchBtn) searchBtn.addEventListener('click', doSearch);
    if (input) {
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
      input.addEventListener('input', U.debounce(() => {
        state.query = input.value.trim();
        update();
      }, 220));
    }

    const cats = U.$('#policyCats');
    if (cats) {
      cats.addEventListener('click', (e) => {
        const btn = e.target.closest('.cat-chip');
        if (!btn) return;
        state.category = btn.getAttribute('data-cat');
        renderCats();
        update();
      });
    }

    const list = U.$('#policyList');
    if (list) {
      list.addEventListener('click', (e) => {
        const item = e.target.closest('.policy-item');
        if (!item) return;
        const id = item.getAttribute('data-id');
        state.activeId = id;
        highlightActive(id);
        renderDetail(id);
      });
    }

    const first = allPolicies()[0];
    state.activeId = first ? first.id : '';
    update();
    renderDetail(state.activeId);
    highlightActive(state.activeId);
  };

  policy.refresh = function () {
    if (!document.querySelector('#view-policy.is-active')) return;
    renderCats();
    update();
  };
})();