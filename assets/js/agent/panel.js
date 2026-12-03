/* ==========================================================
   Agent 对话面板：消息渲染 / 交互 / 模型设置
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const agent = RB.agent;
  const panel = (RB.panel = {});

  let busy = false;
  let opened = false;

  const AVATAR_AI = '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5 4.5 7v5c0 4.6 3.4 8.2 7.5 9.5 4.1-1.3 7.5-4.9 7.5-9.5V7L12 3.5Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  const BOLT = '<svg viewBox="0 0 24 24" fill="none"><path d="M13 3 5.5 13.5H11L9.8 21l7.7-10.7H12L13 3Z" fill="currentColor"/></svg>';

  /* ---------------- Markdown 渲染 ---------------- */
  function inline(escaped) {
    let s = escaped;
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return s;
  }

  function mdToHtml(md) {
    const lines = String(md || '').split('\n');
    let html = '';
    let list = null;
    let buf = [];

    const flushP = () => {
      if (buf.length) {
        html += '<p>' + buf.map(inline).join('<br>') + '</p>';
        buf = [];
      }
    };
    const flushList = () => {
      if (list) { html += '</' + list + '>'; list = null; }
    };

    lines.forEach((raw) => {
      const line = raw.trim();
      if (!line) { flushP(); flushList(); return; }

      const h = line.match(/^#{2,4}\s+(.*)$/);
      if (h) {
        flushP(); flushList();
        html += '<h4>' + inline(U.escape(h[1])) + '</h4>';
        return;
      }
      const li = line.match(/^[-*]\s+(.*)$/);
      if (li) {
        flushP();
        if (list !== 'ul') { flushList(); html += '<ul>'; list = 'ul'; }
        html += '<li>' + inline(U.escape(li[1])) + '</li>';
        return;
      }
      const oli = line.match(/^(\d+)[.、]\s+(.*)$/);
      if (oli) {
        flushP();
        if (list !== 'ol') { flushList(); html += '<ol>'; list = 'ol'; }
        html += '<li>' + inline(U.escape(oli[2])) + '</li>';
        return;
      }
      const quote = line.match(/^>\s?(.*)$/);
      if (quote) {
        flushP(); flushList();
        html += '<div class="src">' + inline(U.escape(quote[1])) + '</div>';
        return;
      }
      buf.push(U.escape(line));
    });
    flushP(); flushList();
    return html;
  }

  /* ---------------- 消息渲染 ---------------- */
  function scrollBottom() {
    const host = U.$('#agentMessages');
    if (host) host.scrollTop = host.scrollHeight;
  }

  function addUser(text) {
    const host = U.$('#agentMessages');
    if (!host) return;
    const node = U.el('div', 'msg msg--user');
    node.innerHTML = '<div class="msg-av">我</div><div class="msg-bubble"><p>' + U.escape(text).replace(/\n/g, '<br>') + '</p></div>';
    host.appendChild(node);
    scrollBottom();
  }

  function traceHtml(trace) {
    if (!trace || !trace.length) return '';
    const rows = trace.map((t) =>
      '<div class="tool-step"><span class="ts-ic">' +
      '<svg viewBox="0 0 24 24" fill="none"><path d="m9 6 6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      '</span>调用 <b>' + U.escape(t.name) + '</b> <code>' + U.escape(t.args || '') + '</code>' +
      '<span class="ts-ok">✓ ' + t.ms + 'ms</span></div>'
    ).join('');
    return '<div class="tool-trace">' + rows + '</div>';
  }

  function syncNote(sync) {
    if (!sync) return '';
    return '<div class="sync-note">' + BOLT + '<span>' + U.escape(sync.label || '已同步风险看板') + '</span></div>';
  }

  function addAI(markdown, trace, sync) {
    const host = U.$('#agentMessages');
    if (!host) return;
    const node = U.el('div', 'msg msg--ai');
    node.innerHTML = '<div class="msg-av">' + AVATAR_AI + '</div>' +
      '<div class="msg-bubble">' + traceHtml(trace) + mdToHtml(markdown) + syncNote(sync) + '</div>';
    host.appendChild(node);
    scrollBottom();
  }

  /* 流式输出：按行/结构化块逐步渲染 */
  async function streamAI(markdown, trace, sync, refs, query) {
    const host = U.$('#agentMessages');
    if (!host) return null;
    const node = U.el('div', 'msg msg--ai');
    node.innerHTML = '<div class="msg-av">' + AVATAR_AI + '</div>' +
      '<div class="msg-bubble">' + traceHtml(trace) + '<div class="stream-body"></div>' + syncNote(sync) + '</div>';
    host.appendChild(node);
    const body = node.querySelector('.stream-body');
    let buffer = [];
    const flush = () => {
      if (!buffer.length) return;
      body.insertAdjacentHTML('beforeend', mdToHtml(buffer.join('\n')));
      buffer = [];
      scrollBottom();
    };
    const lines = String(markdown || '').split('\n');
    for (const line of lines) {
      /* 表格行、列表项连续行合并为结构化块，避免破坏 Markdown */
      if (/^\s*(\||[-*+] |\d+\. )/.test(line)) { buffer.push(line); continue; }
      flush();
      if (line.trim()) {
        body.insertAdjacentHTML('beforeend', mdToHtml(line));
        scrollBottom();
        await U.sleep(26);
      }
    }
    flush();
    if (refs && refs.length) {
      const top = refs[0];
      const sim = typeof top.similarity === 'number' ? top.similarity.toFixed(2) : '—';
      body.insertAdjacentHTML('beforeend',
        '<div class="policy-ref">📎 依据：<b>《' + U.escape(top.title) + '》</b>' +
        (top.source ? ' · ' + U.escape(top.source) : '') +
        ' · 相似度 ' + sim +
        ' <button class="link-btn" data-policy-ref="' + U.escape(top.id) + '">查看原文</button></div>');
      const refBtn = node.querySelector('[data-policy-ref]');
      if (refBtn) {
        refBtn.addEventListener('click', () => {
          if (RB.policy && RB.policy.openSource) {
            RB.policy.openSource(refBtn.getAttribute('data-policy-ref'), query || '');
          }
        });
      }
    }
    scrollBottom();
    return node;
  }

  /* 失败消息 + 重试按钮 */
  function addError(message, retryText) {
    const host = U.$('#agentMessages');
    if (!host) return null;
    const node = U.el('div', 'msg msg--ai');
    node.innerHTML = '<div class="msg-av">' + AVATAR_AI + '</div>' +
      '<div class="msg-bubble"><div class="err-box">' +
      '<p class="err-title">处理失败</p>' +
      '<p class="err-msg">' + U.escape(message || '未知错误') + '</p>' +
      '<button class="btn btn-ghost retry-btn" type="button">重试</button></div></div>';
    host.appendChild(node);
    const btn = node.querySelector('.retry-btn');
    if (btn) {
      btn.addEventListener('click', () => {
        if (retryText) send(retryText);
      });
    }
    scrollBottom();
    return node;
  }

  function addTyping() {
    const host = U.$('#agentMessages');
    if (!host) return null;
    const node = U.el('div', 'msg msg--ai');
    node.innerHTML = '<div class="msg-av">' + AVATAR_AI + '</div>' +
      '<div class="msg-bubble"><span class="typing"><i></i><i></i><i></i></span></div>';
    host.appendChild(node);
    scrollBottom();
    return node;
  }

  const WELCOME = '### 你好，我是 RiskBridge 风控智能体\n我已经接入 **4 个风控工具**，可以直接回答带数据的业务问题，而不是泛泛而谈：\n\n' +
    '- **汇率风险引擎**：走势、敞口测算、对冲方案\n' +
    '- **单据校验引擎**：字段抽取 + 12 条规则纠错\n' +
    '- **物流风险筛查**：航线评分、时效影响、替代路线\n' +
    '- **政策知识检索**：BM25 召回 + 出处引用\n\n' +
    '试着问我一个真实问题，或者点击下方快捷指令。';

  const DEFAULT_CHIPS = ['美元汇率最近走势如何？', '用示例发票演示校验', '上海到汉堡海运风险高吗？', 'RCEP 原产地规则怎么用？'];

  function renderChips(list) {
    const host = U.$('#agentChips');
    if (!host) return;
    const items = list && list.length ? list : DEFAULT_CHIPS;
    host.innerHTML = items.map((q) => '<button class="qchip">' + U.escape(q) + '</button>').join('');
  }

  /* ---------------- 交互 ---------------- */
  function open() {
    const p = U.$('#agentPanel');
    const fab = U.$('#agentFab');
    if (!p) return;
    if (!opened) {
      opened = true;
      renderChips(DEFAULT_CHIPS);
    }
    p.classList.add('is-open');
    p.setAttribute('aria-hidden', 'false');
    if (fab) fab.classList.add('is-hidden');
    setTimeout(() => {
      const ta = U.$('#agentInput');
      if (ta && window.innerWidth > 720) ta.focus();
      scrollBottom();
    }, 220);
  }

  function close() {
    const p = U.$('#agentPanel');
    const fab = U.$('#agentFab');
    if (!p) return;
    p.classList.remove('is-open');
    p.setAttribute('aria-hidden', 'true');
    if (fab) fab.classList.remove('is-hidden');
  }

  async function send(text) {
    if (busy) return;
    const ta = U.$('#agentInput');
    const value = (text != null ? text : (ta ? ta.value : '')).trim();
    if (!value) return;

    open();
    if (ta && text == null) { ta.value = ''; autoGrow(); }

    addUser(value);
    busy = true;
    const sendBtn = U.$('#agentSend');
    if (sendBtn) sendBtn.disabled = true;
    const typing = addTyping();

    const started = performance.now();
    try {
      const res = await agent.run(value);
      const elapsed = performance.now() - started;
      if (elapsed < 420) await U.sleep(420 - elapsed);
      if (typing) typing.remove();
      if (res) {
        await streamAI(res.answer, res.trace, res.sync, res.refs, value);
        renderChips(res.chips);
        if (res.sync && RB.panel.syncStatus) RB.panel.syncStatus();
      }
    } catch (err) {
      if (typing) typing.remove();
      addError(err && err.message ? err.message : '未知错误', value);
    } finally {
      busy = false;
      if (sendBtn) sendBtn.disabled = false;
    }
  }

  function autoGrow() {
    const ta = U.$('#agentInput');
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 96) + 'px';
  }

  function clearChat() {
    const host = U.$('#agentMessages');
    if (!host) return;
    host.innerHTML = '';
    agent.reset();
    addAI(WELCOME);
    renderChips(DEFAULT_CHIPS);
    U.toast('会话上下文已重置', 'info');
  }

  /* ---------------- 设置 ---------------- */
  function syncEngineUI() {
    const cfg = agent.getConfig();
    const isLLM = cfg.engine === 'llm' && cfg.key && cfg.base && cfg.model;
    const pill = U.$('#enginePill');
    const txt = U.$('#engineText');
    const side = U.$('#sideEngineName');
    const status = U.$('#agentStatus');
    if (pill) {
      pill.classList.toggle('is-llm', isLLM);
      pill.title = isLLM ? '大模型：' + cfg.model : '本地规则引擎（离线可用）';
    }
    if (txt) txt.textContent = isLLM ? '大模型' : '本地引擎';
    if (side) side.textContent = isLLM ? '大模型增强模式' : '本地智能引擎';
    if (status) {
      const kbTotal = RB.knowledge ? RB.knowledge.stats().total : 14;
      const kbCustom = RB.knowledge ? RB.knowledge.count() : 0;
      status.innerHTML = '<i class="dot dot--live"></i> ' +
        (isLLM ? '大模型增强 · ' : '') +
        '4 个工具 · 知识库 ' + kbTotal + ' 条' +
        (kbCustom ? '（自定义 ' + kbCustom + '）' : '');
    }
  }

  function openSettings() {
    const modal = U.$('#settingsModal');
    if (!modal) return;
    const cfg = agent.getConfig();
    const base = U.$('#apiBase');
    const key = U.$('#apiKey');
    const model = U.$('#apiModel');
    if (base) base.value = cfg.base || '';
    if (key) key.value = cfg.key || '';
    if (model) model.value = cfg.model || '';
    const radios = U.$$('input[name="engine"]');
    radios.forEach((r) => {
      r.checked = r.value === cfg.engine;
      const opt = r.closest('.engine-opt');
      if (opt) opt.classList.toggle('is-active', r.checked);
    });
    const alert = U.$('#settingsAlert');
    if (alert) alert.hidden = true;
    modal.hidden = false;
  }

  function closeSettings() {
    const modal = U.$('#settingsModal');
    if (modal) modal.hidden = true;
  }

  function saveSettings() {
    const radios = U.$$('input[name="engine"]');
    const engineVal = (radios.find((r) => r.checked) || {}).value || 'local';
    const base = (U.$('#apiBase').value || '').trim();
    const key = (U.$('#apiKey').value || '').trim();
    const model = (U.$('#apiModel').value || '').trim();
    const alert = U.$('#settingsAlert');

    if (engineVal === 'llm' && (!base || !key || !model)) {
      if (alert) {
        alert.hidden = false;
        alert.textContent = '切换到大模型增强需完整填写 Base URL、API Key 与模型名称；也可继续使用本地引擎。';
      }
      return;
    }
    if (engineVal === 'llm' && !/^https?:\/\//i.test(base)) {
      if (alert) {
        alert.hidden = false;
        alert.textContent = '接口地址需以 http:// 或 https:// 开头。';
      }
      return;
    }

    agent.saveConfig({ engine: engineVal, base: base, key: key, model: model });
    syncEngineUI();
    closeSettings();
    U.toast(engineVal === 'llm' ? '已切换至大模型增强模式' : '已切换至本地规则引擎', 'ok', '设置已保存');
  }

  function resetSettings() {
    agent.saveConfig(DEFAULT_CFG);
    U.$('#apiBase').value = '';
    U.$('#apiKey').value = '';
    U.$('#apiModel').value = '';
    U.$$('input[name="engine"]').forEach((r) => {
      r.checked = r.value === 'local';
      const opt = r.closest('.engine-opt');
      if (opt) opt.classList.toggle('is-active', r.checked);
    });
    syncEngineUI();
    U.toast('已恢复默认本地引擎配置', 'info');
  }

  const DEFAULT_CFG = { engine: 'local', base: '', key: '', model: '' };

  /* ---------------- 初始化 ---------------- */
  panel.init = function () {
    agent.loadConfig();
    syncEngineUI();

    const host = U.$('#agentMessages');
    if (host && !host.children.length) addAI(WELCOME);

    const fab = U.$('#agentFab');
    const closeBtn = U.$('#agentClose');
    const clearBtn = U.$('#agentClear');
    const sendBtn = U.$('#agentSend');
    const input = U.$('#agentInput');
    const chips = U.$('#agentChips');

    if (fab) fab.addEventListener('click', open);
    if (closeBtn) closeBtn.addEventListener('click', close);
    if (clearBtn) clearBtn.addEventListener('click', clearChat);
    if (sendBtn) sendBtn.addEventListener('click', () => send());

    if (input) {
      input.addEventListener('input', autoGrow);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          send();
        }
      });
    }

    if (chips) {
      chips.addEventListener('click', (e) => {
        const q = e.target.closest('.qchip');
        if (q) send(q.textContent);
      });
    }

    /* 全局动作委托 */
    document.addEventListener('click', (e) => {
      const action = e.target.closest('[data-action]');
      if (action) {
        const name = action.getAttribute('data-action');
        if (name === 'open-agent') { e.preventDefault(); open(); return; }
        if (name === 'ask') {
          e.preventDefault();
          const q = action.getAttribute('data-q');
          if (q) send(q);
          return;
        }
      }
      const viewEl = e.target.closest('[data-view]');
      if (viewEl && RB.app && RB.app.go) {
        e.preventDefault();
        RB.app.go(viewEl.getAttribute('data-view'));
      }
    });

    /* 设置弹窗 */
    const btnSettings = U.$('#btnSettings');
    const settingsClose = U.$('#settingsClose');
    const settingsCancel = U.$('#settingsCancel');
    const settingsSave = U.$('#settingsSave');
    const settingsReset = U.$('#settingsReset');
    const modal = U.$('#settingsModal');
    const agentSettingsLink = U.$('#agentSettingsLink');

    if (btnSettings) btnSettings.addEventListener('click', openSettings);
    if (agentSettingsLink) agentSettingsLink.addEventListener('click', openSettings);
    if (settingsClose) settingsClose.addEventListener('click', closeSettings);
    if (settingsCancel) settingsCancel.addEventListener('click', closeSettings);
    if (settingsSave) settingsSave.addEventListener('click', saveSettings);
    if (settingsReset) settingsReset.addEventListener('click', resetSettings);
    if (modal) {
      modal.addEventListener('click', (e) => { if (e.target === modal) closeSettings(); });
    }

    const choice = U.$('#engineChoice');
    if (choice) {
      choice.addEventListener('change', () => {
        U.$$('.engine-opt', choice).forEach((opt) => {
          const r = opt.querySelector('input');
          opt.classList.toggle('is-active', !!(r && r.checked));
        });
      });
    }

    /* 快捷键 */
    document.addEventListener('keydown', (e) => {
      if ((e.altKey || (e.metaKey && !e.ctrlKey)) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        const p = U.$('#agentPanel');
        if (p && p.classList.contains('is-open')) close(); else open();
      }
      if (e.key === 'Escape') {
        const kb = U.$('#kbModal');
        if (kb && !kb.hidden) {
          kb.hidden = true;
          document.body.style.overflow = '';
          return;
        }
        const m = U.$('#settingsModal');
        if (m && !m.hidden) { closeSettings(); return; }
        const c = U.$('#checklistModal');
        if (c && !c.hidden) {
          c.hidden = true;
          document.body.style.overflow = '';
          return;
        }
        const p = U.$('#agentPanel');
        if (p && p.classList.contains('is-open')) close();
      }
    });
  };

  /* 供其他模块调用 */
  panel.ask = function (text, opts) {
    open();
    const ta = U.$('#agentInput');
    if (ta && !(opts && opts.autoSend)) {
      ta.value = text || '';
      autoGrow();
      ta.focus();
      return;
    }
    if (text) {
      setTimeout(() => send(text), 120);
    }
  };

  /* 供政策、单据等模块直接调用 */
  agent.ask = panel.ask;
  panel.syncStatus = syncEngineUI;

  panel.open = open;
  panel.close = close;
  panel.send = send;
  panel.markdown = mdToHtml;
})();