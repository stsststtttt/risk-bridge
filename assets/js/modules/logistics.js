/* ==========================================================
   跨境物流风险筛查模块
   航线事件库 + 多维加权评分 + 替代路线建议
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const D = RB.data;
  const lg = (RB.logistics = {});

  const MODE_META = {
    sea: { name: '海运整柜', baseDays: 32, geoFactor: 1, costRate: 1.0, label: 'FCL 海运' },
    'sea-lcl': { name: '海运拼箱', baseDays: 36, geoFactor: 1, costRate: 1.15, label: 'LCL 海运' },
    air: { name: '空运', baseDays: 6, geoFactor: 0.35, costRate: 0.28, label: '空运' },
    rail: { name: '中欧班列', baseDays: 22, geoFactor: 0.65, costRate: 0.62, label: '铁路' },
    express: { name: '国际快递', baseDays: 4, geoFactor: 0.2, costRate: 0.2, label: '快递' }
  };

  const WEIGHTS = { geo: 0.28, port: 0.22, carrier: 0.16, cargo: 0.16, time: 0.18 };
  const FACTOR_LABEL = { geo: '航线地缘', port: '港口拥堵', carrier: '承运稳定', cargo: '货物合规', time: '时效压力' };

  const state = (lg.state = { origin: '上海港', dest: '德国汉堡港', mode: 'sea', carrier: 'cosco', cargo: 'general', value: 35, urgent: false });

  function findRegion(dest) {
    for (const key in D.regions) {
      if (D.regions[key].dests.indexOf(dest) !== -1) return { key: key, region: D.regions[key] };
    }
    return { key: 'eu', region: D.regions.eu };
  }

  function carrierMeta(id) {
    return D.carriers.find((c) => c.id === id) || D.carriers[0];
  }

  function levelOf(score) {
    /* 评级统一走全站阈值：≥65 高风险 / 40–64 中风险 / <40 低风险 */
    const lv = RB.scoring.level(score);
    const chip = lv.key === 'high' ? 'chip--danger' : lv.key === 'mid' ? 'chip--warn' : 'chip--ok';
    const cls = lv.key === 'high' ? 'is-bad' : lv.key === 'mid' ? 'is-warn' : 'is-ok';
    return { name: lv.name, cls: cls, color: lv.color, chip: chip };
  }

  const CARRIER_FILTER = {
    sea: ['maersk', 'msc', 'cosco', 'cma', 'hapag', 'evergreen', 'one'],
    'sea-lcl': ['maersk', 'msc', 'cosco', 'cma', 'hapag', 'one'],
    air: ['sf', 'dhl', 'maersk', 'cma'],
    express: ['sf', 'dhl'],
    rail: ['cr']
  };

  function renderCarriers(mode, preferred) {
    const sel = U.$('#lgCarrier');
    if (!sel) return preferred || 'maersk';
    const allow = CARRIER_FILTER[mode] || CARRIER_FILTER.sea;
    const list = D.carriers.filter((c) => allow.indexOf(c.id) !== -1);
    sel.innerHTML = list.map((c) => '<option value="' + c.id + '">' + c.name + '</option>').join('');
    let fallback = list[0].id;
    if (mode === 'air' && list.some((c) => c.id === 'sf')) fallback = 'sf';
    if (mode === 'express' && list.some((c) => c.id === 'dhl')) fallback = 'dhl';
    const pick = preferred && list.some((c) => c.id === preferred) ? preferred : fallback;
    sel.value = pick;
    return pick;
  }

  /* ---------------- 核心计算 ---------------- */
  function compute(input) {
    const inp = Object.assign({}, state, input || {});
    const match = findRegion(inp.dest);
    const region = match.region;
    const mode = MODE_META[inp.mode] || MODE_META.sea;
    const carrier = carrierMeta(inp.carrier);
    const cargo = D.cargoMeta[inp.cargo] || D.cargoMeta.general;

    const f = {
      geo: U.clamp(region.factors.geo * mode.geoFactor + (inp.mode === 'express' ? -6 : 0), 4, 100),
      port: U.clamp(region.factors.port * (inp.mode === 'air' || inp.mode === 'express' ? 0.3 : inp.mode === 'rail' ? 0.55 : 1), 4, 100),
      carrier: U.clamp((100 - carrier.reliability) * 0.85 + region.factors.carrier * 0.35, 4, 100),
      cargo: U.clamp(region.factors.cargo + cargo.adj, 4, 100),
      time: U.clamp(region.factors.time + (inp.urgent ? 22 : 0), 4, 100)
    };

    let score = 0;
    for (const k in WEIGHTS) score += f[k] * WEIGHTS[k];
    if (Number(inp.value) > 100) score += 4;
    if (Number(inp.value) < 5) score -= 4;
    score = Math.round(U.clamp(score, 5, 96));

    const etaDays = Math.round(mode.baseDays * (1 + score / 260) + (inp.urgent ? 0 : 0));
    const costDelta = Math.round((score / 100) * mode.costRate * Number(inp.value || 0) * 3) / 100;

    let events = region.events.slice();
    if (inp.mode === 'air' || inp.mode === 'express') {
      events = events.filter((e) => !/港|绕行|运河|罢工|锚地|堆场/.test(e.title + e.desc));
      if (!events.length) events = [{ title: '空运干线运行正常', level: 'low', desc: '主要枢纽机场舱位充足，未见明显异常。', impact: '基本无影响' }];
    }

    const advice = [];
    events.forEach((e) => {
      if (e.level !== 'low') {
        advice.push({ type: 'risk', title: e.title, desc: e.desc + '（影响：' + e.impact + '）' });
      }
    });
    region.advice.forEach((a) => advice.push(a));

    if (cargo.adj >= 7) {
      advice.push({ type: 'risk', title: cargo.name + '运输合规提示', desc: cargo.note });
    }
    if (inp.urgent) {
      advice.push({
        type: 'risk', title: '时效敏感订单建议拆分配送',
        desc: '首批 30% 货量改走' + (inp.mode === 'sea' ? '空运/班列' : '更快的直飞方案') + '保障交期，其余走经济路径控制成本。'
      });
    }
    if (score < 35) {
      advice.push({ type: 'ok', title: '当前路径风险可控', desc: '建议维持现有方案，按常规节奏订舱并保留 3 天缓冲。' });
    }
    advice.push({
      type: 'ok', title: '保险配置建议',
      desc: '按货值 ' + Number(inp.value).toFixed(1) + ' 万美元投保一切险' +
        (region.factors.geo > 60 ? '，并附加战争险与罢工险' : '，可附加碰损破碎险') + '。'
    });

    return {
      origin: inp.origin, dest: inp.dest, mode: inp.mode, modeName: mode.name, modeLabel: mode.label,
      regionKey: match.key, regionName: region.name,
      carrier: carrier.name, cargo: cargo.name,
      score: score, level: levelOf(score),
      etaDays: etaDays, costDelta: costDelta,
      factors: f, events: events, advice: advice.slice(0, 6)
    };
  }

  lg.compute = compute;

  lg.screen = function (input) {
    return compute(input || {});
  };

  /* ---------------- 渲染 ---------------- */
  function render(r, silent) {
    const empty = U.$('#lgEmpty');
    const result = U.$('#lgResult');
    if (empty) empty.hidden = true;
    if (result) result.hidden = false;

    const scoreNode = U.$('#lgScore');
    if (scoreNode) {
      scoreNode.className = 'score-badge score-badge--lg ' + r.level.cls;
      scoreNode.innerHTML = '<span>' + r.score + '</span><small>风险分</small>';
    }
    const sub = U.$('#lgResultSub');
    if (sub) sub.textContent = r.regionName + ' · ' + r.modeName + ' · ' + r.carrier + ' · ' + r.level.name;

    const modeChip = U.$('#lgModeChip');
    if (modeChip) { modeChip.textContent = r.modeName; modeChip.className = 'chip ' + r.level.chip; }

    const route = U.$('#lgRoute');
    if (route) {
      route.innerHTML =
        '<div class="lg-node"><strong>' + U.escape(r.origin) + '</strong><span>起运地</span></div>' +
        '<div class="lg-path">' +
        '<svg viewBox="0 0 200 26" preserveAspectRatio="none">' +
        '<line x1="6" y1="13" x2="194" y2="13" stroke="rgba(255,255,255,.28)" stroke-width="1.4" stroke-dasharray="5 4"/>' +
        '<circle cx="6" cy="13" r="3" fill="#7fc4f2"/>' +
        '<circle cx="194" cy="13" r="3" fill="#ffb86b"/>' +
        '<path d="M92 13h16m0 0-4-4m4 4-4 4" stroke="#dceaf6" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
        '</svg>' +
        '<span class="lp-label">' + r.modeLabel + ' · 约 ' + r.etaDays + ' 天 · 成本增量 ' + U.fmt.num(r.costDelta, 1) + ' 万美元</span>' +
        '</div>' +
        '<div class="lg-node"><strong>' + U.escape(r.dest) + '</strong><span>' + r.regionName + '</span></div>';
    }

    const factors = U.$('#lgFactors');
    if (factors) {
      factors.innerHTML = Object.keys(FACTOR_LABEL).map((k) => {
        const v = Math.round(r.factors[k]);
        const color = v >= 70 ? '#c93b3b' : v >= 45 ? '#b8800a' : '#19915f';
        return '<div class="lg-factor"><span class="lf-name">' + FACTOR_LABEL[k] + '</span>' +
          '<div class="lf-bar"><span style="background:' + color + '"></span></div>' +
          '<span class="lf-val">' + v + '</span></div>';
      }).join('');
      requestAnimationFrame(() => {
        U.$$('.lf-bar span', factors).forEach((bar, i) => {
          const k = Object.keys(FACTOR_LABEL)[i];
          bar.style.width = Math.round(r.factors[k]) + '%';
        });
      });
    }

    const advice = U.$('#lgAdvice');
    if (advice) {
      const ico = '<svg viewBox="0 0 24 24" fill="none"><path d="M12 4.5 20.5 19h-17L12 4.5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 10v3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="16" r=".9" fill="currentColor"/></svg>';
      const icoOk = '<svg viewBox="0 0 24 24" fill="none"><path d="m6 12.5 3.6 3.5L18 7.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      advice.innerHTML = r.advice.map((a) =>
        '<div class="advice-item ' + (a.type === 'risk' ? 'is-risk' : 'is-ok') + '">' +
        '<span class="ai-ic">' + (a.type === 'risk' ? ico : icoOk) + '</span>' +
        '<div><strong>' + U.escape(a.title) + '</strong><br>' + U.escape(a.desc) + '</div></div>'
      ).join('');
    }

    const badge = U.$('#badgeLg');
    if (badge) {
      const high = r.score >= 65;
      badge.textContent = high ? '高' : '低';
      badge.className = 'nav-badge' + (high ? '' : ' nav-badge--ok');
      badge.style.background = high ? '' : 'rgba(25,145,95,.9)';
    }

    if (!silent) {
      if (r.score >= 65) {
        U.toast(r.regionName + ' 航线风险分 ' + r.score + '，建议启用替代方案', 'warn', '筛查完成');
      } else {
        U.toast(r.regionName + ' 航线风险分 ' + r.score + '，处于可控区间', 'ok', '筛查完成');
      }
    }
  }

  function readForm() {
    const v = (id) => { const n = U.$(id); return n ? n.value : ''; };
    return {
      origin: v('#lgOrigin'),
      dest: v('#lgDest'),
      mode: v('#lgMode'),
      carrier: v('#lgCarrier'),
      cargo: v('#lgCargo'),
      value: Number(v('#lgValue')) || 1,
      urgent: !!(U.$('#lgUrgent') && U.$('#lgUrgent').checked)
    };
  }

  /* ---------------- 初始化 ---------------- */
  lg.init = function () {
    if (!U.$('#view-logistics')) return;

    const originSel = U.$('#lgOrigin');
    const destSel = U.$('#lgDest');
    const carrierSel = U.$('#lgCarrier');

    if (originSel) {
      originSel.innerHTML = D.origins.map((o) => '<option value="' + o + '">' + o + '</option>').join('');
      originSel.value = state.origin;
    }
    if (destSel) {
      destSel.innerHTML = Object.keys(D.regions).map((k) => {
        const r = D.regions[k];
        return '<optgroup label="' + r.name + '">' +
          r.dests.map((d) => '<option value="' + d + '">' + d + '</option>').join('') +
          '</optgroup>';
      }).join('');
      destSel.value = state.dest;
    }
    if (carrierSel) {
      state.carrier = renderCarriers(state.mode, state.carrier);
    }

    const timeChip = U.$('#lgDataTime');
    if (timeChip) timeChip.textContent = '事件库更新：' + U.fmt.date(D.today);

    const form = U.$('#lgForm');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const input = readForm();
        Object.assign(state, input);
        render(compute(input));
      });
    }

    const modeSel = U.$('#lgMode');
    if (modeSel) {
      modeSel.addEventListener('change', () => {
        const chip = U.$('#lgModeChip');
        if (chip) chip.textContent = (MODE_META[modeSel.value] || MODE_META.sea).name;
        state.carrier = renderCarriers(modeSel.value, state.carrier);
      });
    }

    /* 预置一次结果，便于首屏演示 */
    render(compute(state), true);

    /* 空状态演示样例：与总览「红海绕行 10–14 天」对齐 */
    const demo = U.$('#lgDemoBtn');
    if (demo) {
      demo.addEventListener('click', () => {
        const set = (id, v) => { const n = U.$(id); if (n) n.value = v; };
        set('#lgOrigin', '上海港');
        set('#lgDest', '德国汉堡港');
        set('#lgMode', 'sea');
        set('#lgCargo', 'general');
        set('#lgValue', '35');
        const urgent = U.$('#lgUrgent');
        if (urgent) urgent.checked = false;
        const input = readForm();
        Object.assign(state, input);
        render(compute(input));
        U.toast('已载入演示样例：上海→汉堡海运，红海绕行 10–14 天', 'ok');
      });
    }
  };

  /* 智能体筛查结果回填表单并渲染（不切换视图） */
  lg.applyAgentInput = function (input) {
    const inp = input || {};
    const destSel = U.$('#lgDest');
    const modeSel = U.$('#lgMode');
    const valueInput = U.$('#lgValue');
    const urgentInput = U.$('#lgUrgent');

    if (inp.dest && destSel) {
      const exists = Object.keys(D.regions).some((k) => D.regions[k].dests.indexOf(inp.dest) !== -1);
      if (exists) destSel.value = inp.dest;
    }
    if (inp.mode && modeSel) {
      modeSel.value = inp.mode;
      state.carrier = renderCarriers(inp.mode, state.carrier);
    }
    if (inp.value && valueInput) valueInput.value = inp.value;
    if (urgentInput && inp.urgent != null) urgentInput.checked = !!inp.urgent;

    const form = readForm();
    Object.assign(state, form);
    const result = compute(form);
    render(result, true);
    return result;
  };

  lg.refresh = function () {
    if (!document.querySelector('#view-logistics.is-active')) return;
    if (U.$('#lgResult') && !U.$('#lgResult').hidden) {
      render(compute(readForm()), true);
    }
  };
})();