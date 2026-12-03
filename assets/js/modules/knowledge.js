/* ==========================================================
   外贸知识库：自定义条目加载、持久化与检索接入
   支持 JSON / Markdown / TXT 导入，与内置政策库合并参与 BM25
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const D = RB.data;
  const K = (RB.knowledge = {});

  const STORAGE_KEY = 'rb_knowledge_v1';
  const MAX_ITEMS = 200;
  const CAT_SET = ['原产地', '关税', '合规认证', '退税结汇', '监管模式', '贸易救济', '自定义'];

  let custom = [];
  const listeners = [];

  /* ---------------- 数据规整 ---------------- */
  function clip(str, max) {
    const s = String(str == null ? '' : str).trim();
    return s.length > max ? s.slice(0, max) + '…' : s;
  }

  function toArr(v) {
    if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
    if (v == null || v === '') return [];
    return String(v).split(/[\n;；]+/).map((x) => x.trim()).filter(Boolean);
  }

  function normalize(raw) {
    if (typeof raw === 'string') {
      const t = raw.trim();
      if (!t) return null;
      raw = { title: t.split('\n')[0].slice(0, 80), summary: t };
    }
    if (!raw || typeof raw !== 'object') return null;

    const title = clip(raw.title || raw.name, 120);
    if (!title) return null;

    let category = String(raw.category || raw['分类'] || '自定义').trim();
    if (CAT_SET.indexOf(category) === -1) category = '自定义';

    return {
      title: title,
      summary: clip(raw.summary || raw.content || raw.desc || raw['摘要'] || '（自定义条目，未填写摘要）', 1200),
      region: clip(raw.region || raw['地区'] || '自定义', 40),
      category: category,
      level: clip(raw.level || raw['层级'] || '自定义', 40),
      effective: clip(raw.effective || raw['生效'] || '—', 30),
      updated: clip(raw.updated || raw['更新'] || U.fmt.date(new Date()), 30),
      impact: raw.impact === 'high' ? 'high' : 'mid',
      points: toArr(raw.points || raw['要点']).slice(0, 12).map((x) => clip(x, 300)),
      applies: toArr(raw.applies || raw['适用']).slice(0, 8).map((x) => clip(x, 200)),
      tags: toArr(raw.tags || raw['标签']).slice(0, 12).map((x) => clip(x, 40)),
      source: clip(raw.source || raw['来源'] || '用户导入知识库', 120)
    };
  }

  /* ---------------- 持久化 ---------------- */
  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, items: custom }));
    } catch (e) {
      /* 存储超限时保留最近 60 条 */
      try {
        custom = custom.slice(0, 60);
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, items: custom }));
        U.toast('浏览器存储接近上限，已保留最近 60 条自定义条目', 'warn');
      } catch (e2) {
        U.toast('本地存储不可用，导入内容仅在当前会话生效', 'warn');
      }
    }
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const json = JSON.parse(raw);
      const arr = Array.isArray(json) ? json : (json.items || []);
      custom = arr.map((raw, i) => {
        const p = normalize(raw);
        if (!p) return null;
        p.id = raw && raw.id ? raw.id : 'kb-loaded-' + i;
        p.custom = true;
        return p;
      }).filter(Boolean);
    } catch (e) {
      custom = [];
    }
  }

  function emit() {
    listeners.forEach((fn) => {
      try { fn(); } catch (e) { /* 忽略订阅者异常 */ }
    });
  }

  /* ---------------- 对外数据接口 ---------------- */
  K.all = function () {
    return D.policies.concat(custom);
  };

  K.custom = function () {
    return custom.slice();
  };

  K.count = function () {
    return custom.length;
  };

  K.stats = function () {
    return { builtin: D.policies.length, custom: custom.length, total: D.policies.length + custom.length };
  };

  K.subscribe = function (fn) {
    if (typeof fn === 'function') listeners.push(fn);
  };

  K.add = function (items) {
    const list = (Array.isArray(items) ? items : [items]).map(normalize).filter(Boolean);
    if (!list.length) return 0;
    const stamp = Date.now().toString(36);
    list.forEach((p, i) => {
      p.id = 'kb-' + stamp + '-' + i;
      p.custom = true;
    });
    custom = list.concat(custom).slice(0, MAX_ITEMS);
    save();
    emit();
    return list.length;
  };

  K.remove = function (id) {
    const before = custom.length;
    custom = custom.filter((p) => p.id !== id);
    if (custom.length === before) return false;
    save();
    emit();
    return true;
  };

  K.clear = function () {
    const n = custom.length;
    custom = [];
    save();
    emit();
    return n;
  };

  K.exportJson = function () {
    return JSON.stringify({
      exportedAt: new Date().toISOString(),
      count: custom.length,
      policies: custom.map((p) => ({
        title: p.title, summary: p.summary, region: p.region, category: p.category,
        level: p.level, effective: p.effective, updated: p.updated, impact: p.impact,
        points: p.points, applies: p.applies, tags: p.tags, source: p.source
      }))
    }, null, 2);
  };

  /* ---------------- 文件解析 ---------------- */
  function parseBlocks(text) {
    const blocks = text.split(/\n\s*-{3,}\s*\n/);
    const out = [];
    blocks.forEach((block) => {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length) return;
      const item = { points: [] };
      const summary = [];
      let headTitle = '';

      lines.forEach((line) => {
        if (/^#{1,3}\s+/.test(line)) {
          headTitle = line.replace(/^#{1,3}\s+/, '').trim();
          return;
        }
        const kv = line.match(/^([A-Za-z\u4e00-\u9fa5]+)\s*[:：]\s*(.+)$/);
        if (kv) {
          const keyMap = {
            title: 'title', '标题': 'title', region: 'region', '地区': 'region',
            category: 'category', '分类': 'category', level: 'level', '层级': 'level',
            effective: 'effective', '生效': 'effective', updated: 'updated', '更新': 'updated',
            impact: 'impact', '影响': 'impact', source: 'source', '来源': 'source',
            summary: 'summary', '摘要': 'summary', tags: 'tags', '标签': 'tags',
            applies: 'applies', '适用': 'applies'
          };
          const mapped = keyMap[kv[1].toLowerCase()];
          if (mapped) {
            if (mapped === 'summary') summary.push(kv[2].trim());
            else item[mapped] = kv[2].trim();
            return;
          }
        }
        if (/^[-*]\s+/.test(line)) {
          item.points.push(line.replace(/^[-*]\s+/, ''));
          return;
        }
        summary.push(line);
      });

      const title = item.title || headTitle || lines[0].slice(0, 80);
      out.push(Object.assign({}, item, {
        title: title,
        summary: item.summary || summary.join(' ')
      }));
    });
    return out;
  }

  K.parse = function (text, filename) {
    const raw = String(text || '').replace(/^\uFEFF/, '').trim();
    if (!raw) return [];
    const isJson = /\.json$/i.test(filename || '') || /^[\[{]/.test(raw);
    if (isJson) {
      let json;
      try {
        json = JSON.parse(raw);
      } catch (e) {
        throw new Error('JSON 格式有误，请检查引号与逗号');
      }
      const arr = Array.isArray(json) ? json : (json.policies || json.items || json.data || json.entries || []);
      if (!Array.isArray(arr)) return [];
      return arr.map(normalize).filter(Boolean);
    }
    return parseBlocks(raw).map(normalize).filter(Boolean);
  };

  /* ---------------- 导入后的看板联动 ---------------- */
  function afterAdd(n) {
    if (!n) {
      U.toast('未解析到有效条目，请检查标题与格式', 'warn', '导入失败');
      return false;
    }
    const stats = K.stats();
    RB.store.kb = stats;
    RB.store.bumpKpi('policy', n, '知识库新增 ' + n + ' 条自定义政策');
    RB.store.record({
      module: 'policy',
      level: 'mid',
      title: '知识库新增 ' + n + ' 条自定义政策',
      desc: '已纳入 BM25 检索与智能体问答，当前共 ' + stats.total + ' 条',
      key: 'kb-import-' + Date.now()
    });
    if (RB.policy && RB.policy.invalidate) {
      RB.policy.invalidate();
      if (RB.policy.refresh) RB.policy.refresh();
    }
    U.toast('已解析并加入 ' + n + ' 条，当前自定义 ' + stats.custom + ' 条', 'ok', '知识库已更新');
    return true;
  }

  K.importText = function (text, filename) {
    let items;
    try {
      items = K.parse(text, filename);
    } catch (e) {
      U.toast(e.message, 'err', '解析失败');
      return 0;
    }
    const n = K.add(items);
    afterAdd(n);
    return n;
  };

  K.importFile = function (file) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      U.toast('知识库文件请控制在 2MB 以内', 'err', '文件过大');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => K.importText(String(reader.result), file.name);
    reader.onerror = () => U.toast('文件读取失败，请重试', 'err');
    reader.readAsText(file, 'utf-8');
  };

  /* ---------------- 管理界面 ---------------- */
  function renderStats() {
    const stats = K.stats();
    RB.store.kb = stats;

    const host = U.$('#kbStats');
    if (host) {
      host.innerHTML =
        '<div class="kb-stat"><strong>' + stats.builtin + '</strong><span>内置政策</span></div>' +
        '<div class="kb-stat"><strong>' + stats.custom + '</strong><span>自定义条目</span></div>' +
        '<div class="kb-stat"><strong>' + stats.total + '</strong><span>可检索总数</span></div>';
    }
    const badge = U.$('#kbTotal');
    if (badge) badge.textContent = String(stats.total);
    const count = U.$('#kbCount');
    if (count) count.textContent = String(stats.custom);
  }

  function renderList() {
    const host = U.$('#kbList');
    if (!host) return;
    if (!custom.length) {
      host.innerHTML = '<div class="kb-empty">尚未导入自定义条目。支持 JSON、Markdown 与 TXT，导入后将与内置政策一起参与检索。</div>';
      return;
    }
    host.innerHTML = custom.map((p) =>
      '<div class="kb-item" data-id="' + U.escape(p.id) + '">' +
      '<div class="kb-item-main">' +
      '<div class="kb-item-title">' + U.escape(p.title) + '<span class="chip chip--soft">自定义</span></div>' +
      '<div class="kb-item-meta">' + U.escape(p.region) + ' · ' + U.escape(p.category) + ' · ' + U.escape(p.source) + '</div>' +
      '<div class="kb-item-sum">' + U.escape(p.summary) + '</div>' +
      '</div>' +
      '<button class="icon-btn icon-btn--sm kb-del" data-del="' + U.escape(p.id) + '" title="移除该条目" aria-label="移除">' +
      '<svg viewBox="0 0 24 24" fill="none"><path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.9 12.2a1 1 0 0 0 1 .8h7.2a1 1 0 0 0 1-.8L17.5 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      '</button></div>'
    ).join('');
  }

  K.open = function () {
    const modal = U.$('#kbModal');
    if (!modal) return;
    renderStats();
    renderList();
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  };

  K.close = function () {
    const modal = U.$('#kbModal');
    if (modal) modal.hidden = true;
    document.body.style.overflow = '';
  };

  const TEMPLATE = [
    '# 欧盟电池法规新规解读',
    'region: 欧盟',
    'category: 合规认证',
    'level: 强制法规',
    'effective: 2026-08-18',
    'source: 欧盟官方公报（示例）',
    'summary: 进入欧盟市场的电池产品需提供碳足迹声明与回收标识，跨境电商同样适用。',
    '- 电池护照信息须可追溯至制造商',
    '- 回收标识需在产品与包装上同时展示',
    '- 平台要求卖家上传合规声明',
    'tags: 电池, 欧盟, 合规'
  ].join('\n');

  K.init = function () {
    load();
    KB = K;
    RB.store.kb = K.stats();

    const manageBtn = U.$('#kbManageBtn');
    if (manageBtn) manageBtn.addEventListener('click', K.open);
    const agentKbLink = U.$('#agentKbLink');
    if (agentKbLink) agentKbLink.addEventListener('click', K.open);

    const modal = U.$('#kbModal');
    const closeBtn = U.$('#kbClose');
    const doneBtn = U.$('#kbDone');
    if (closeBtn) closeBtn.addEventListener('click', K.close);
    if (doneBtn) doneBtn.addEventListener('click', K.close);
    if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) K.close(); });

    const fileInput = U.$('#kbFile');
    const drop = U.$('#kbDrop');
    if (drop && fileInput) {
      drop.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', () => {
        if (fileInput.files && fileInput.files[0]) K.importFile(fileInput.files[0]);
        fileInput.value = '';
      });
      ['dragenter', 'dragover'].forEach((ev) =>
        drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('is-drag'); }));
      ['dragleave', 'drop'].forEach((ev) =>
        drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('is-drag'); }));
      drop.addEventListener('drop', (e) => {
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) K.importFile(f);
      });
    }

    const paste = U.$('#kbPaste');
    const addBtn = U.$('#kbAddPaste');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        if (!paste || !paste.value.trim()) { U.toast('请先粘贴知识条目内容', 'warn'); return; }
        const n = K.importText(paste.value, 'paste.md');
        if (n) paste.value = '';
      });
    }

    const tplBtn = U.$('#kbTemplate');
    if (tplBtn && paste) {
      tplBtn.addEventListener('click', () => {
        paste.value = TEMPLATE;
        paste.focus();
      });
    }

    const exportBtn = U.$('#kbExport');
    if (exportBtn) {
      exportBtn.addEventListener('click', () => {
        if (!custom.length) { U.toast('暂无自定义条目可导出', 'warn'); return; }
        try {
          const blob = new Blob([K.exportJson()], { type: 'application/json;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = '外贸知识库-' + U.fmt.date(new Date()) + '.json';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 2000);
          U.toast('已导出 ' + custom.length + ' 条自定义政策', 'ok', '导出成功');
        } catch (e) {
          U.toast('导出失败，请检查浏览器权限', 'err');
        }
      });
    }

    const clearBtn = U.$('#kbClear');
    if (clearBtn) {
      let arm = false;
      clearBtn.addEventListener('click', () => {
        if (!custom.length) { U.toast('当前没有自定义条目', 'warn'); return; }
        if (!arm) {
          arm = true;
          clearBtn.textContent = '再次点击确认清空';
          setTimeout(() => { arm = false; clearBtn.textContent = '清空自定义'; }, 4000);
          return;
        }
        const n = K.clear();
        arm = false;
        clearBtn.textContent = '清空自定义';
        if (RB.policy && RB.policy.invalidate) RB.policy.invalidate();
        if (RB.policy && RB.policy.refresh) RB.policy.refresh();
        U.toast('已清空 ' + n + ' 条自定义条目，内置政策保留', 'info');
      });
    }

    const list = U.$('#kbList');
    if (list) {
      list.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-del]');
        if (!btn) return;
        const id = btn.getAttribute('data-del');
        if (K.remove(id)) {
          if (RB.policy && RB.policy.invalidate) RB.policy.invalidate();
          if (RB.policy && RB.policy.refresh) RB.policy.refresh();
          U.toast('已移除该条目', 'info');
        }
      });
    }

    /* 数据变化后同步界面、智能体头部与看板 */
    K.subscribe(() => {
      renderStats();
      renderList();
      if (RB.panel && RB.panel.syncStatus) RB.panel.syncStatus();
    });

    renderStats();
    renderList();
  };

  let KB = null;
  K.ready = function () { return KB !== null; };
})();