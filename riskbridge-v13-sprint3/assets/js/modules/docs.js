/* ==========================================================
   外贸单据识别与纠错模块
   解析器 + 12 条合规校验规则 + 整改清单
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const D = RB.data;
  const docs = (RB.docs = {});

  const state = (docs.state = {
    fileName: '',
    fileKind: '',
    fields: {},
    issues: [],
    score: null,
    text: ''
  });

  const FIELD_ORDER = ['invoiceNo', 'invoiceDate', 'seller', 'buyer', 'contractCurrency', 'currency',
    'pol', 'pod', 'terms', 'hs', 'origin', 'qty', 'unitPrice', 'amount', 'netWeight', 'grossWeight',
    'packages', 'etd'];

  const FIELD_LABEL = {};
  D.docFields.forEach((f) => { FIELD_LABEL[f.key] = f.label; });

  const PORT_COUNTRY = {
    hamburg: 'germany', rotterdam: 'netherlands', antwerp: 'belgium', felixstowe: 'united kingdom',
    'los angeles': 'united states', 'long beach': 'united states', oakland: 'united states',
    seattle: 'united states', 'new york': 'united states', savannah: 'united states',
    houston: 'united states', busan: 'korea', tokyo: 'japan', osaka: 'japan',
    singapore: 'singapore', 'ho chi minh': 'vietnam', 'laem chabang': 'thailand',
    'port klang': 'malaysia', jakarta: 'indonesia', sydney: 'australia', melbourne: 'australia',
    auckland: 'new zealand', dubai: 'uae', jebel: 'uae', daman: 'saudi arabia',
    santos: 'brazil', 'buenos aires': 'argentina', durban: 'south africa', lagos: 'nigeria',
    mombasa: 'kenya', alexandria: 'egypt', 'nhava sheva': 'india', chennai: 'india',
    colombo: 'sri lanka', chittagong: 'bangladesh',
    '釜山': 'korea', '汉堡': 'germany', '鹿特丹': 'netherlands', '洛杉矶': 'united states',
    '新加坡': 'singapore', '东京': 'japan', '悉尼': 'australia', '迪拜': 'uae', '桑托斯': 'brazil'
  };
  const COUNTRY_CN = {
    germany: '德国', netherlands: '荷兰', belgium: '比利时', 'united kingdom': '英国',
    'united states': '美国', usa: '美国', korea: '韩国', 'south korea': '韩国', japan: '日本',
    singapore: '新加坡', vietnam: '越南', thailand: '泰国', malaysia: '马来西亚',
    indonesia: '印尼', australia: '澳大利亚', 'new zealand': '新西兰', uae: '阿联酋',
    'saudi arabia': '沙特', brazil: '巴西', argentina: '阿根廷', 'south africa': '南非',
    nigeria: '尼日利亚', kenya: '肯尼亚', egypt: '埃及', india: '印度',
    'sri lanka': '斯里兰卡', bangladesh: '孟加拉'
  };

  const TERMS_WHITELIST = ['FOB', 'CFR', 'CIF', 'EXW', 'FCA', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'];

  /* ---------------- 解析工具 ---------------- */
  function pick(text, patterns) {
    for (let i = 0; i < patterns.length; i++) {
      const m = text.match(patterns[i]);
      if (m && m[1] != null) {
        const v = m[1].trim().replace(/[；;。]$/, '');
        if (v) return v;
      }
    }
    return '';
  }

  function num(v) {
    if (v == null || v === '') return NaN;
    const m = String(v).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : NaN;
  }

  function money(v) {
    if (!v) return { currency: '', value: NaN };
    const cm = String(v).match(/(USD|EUR|CNY|RMB|GBP|JPY|HKD)/i);
    return { currency: cm ? cm[1].toUpperCase() : '', value: num(v) };
  }

  function dateOf(v) {
    if (!v) return null;
    const m = String(v).match(/(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function parse(text) {
    const out = {};
    D.docFields.forEach((f) => {
      const v = pick(text, f.patterns);
      if (v) out[f.key] = v;
    });
    if (!out.invoiceNo) {
      const m = text.match(/(INV|PKG|CUS|CI|PI)[-\s]?[\w-]{3,}/i);
      if (m) out.invoiceNo = m[0];
    }
    return out;
  }

  /* ---------------- 校验规则 ---------------- */
  function validate(fields, rawText) {
    const issues = [];
    const hs = (fields.hs || '').replace(/[^\d]/g, '');
    const hsLen = hs.length;
    const amount = money(fields.amount);
    const unit = money(fields.unitPrice);
    const qty = num(fields.qty);
    const net = num(fields.netWeight);
    const gross = num(fields.grossWeight);
    const invDate = dateOf(fields.invoiceDate);
    const etd = dateOf(fields.etd);
    const terms = (fields.terms || '').toUpperCase();
    const pod = (fields.pod || '').toLowerCase();
    const buyer = (fields.buyer || '').toLowerCase();

    /* R01 HS 编码位数 */
    if (!hs) {
      issues.push({ rule: 'R01', sev: 'high', field: 'hs', title: 'HS 编码缺失',
        desc: '单据中未识别到商品编码，海关无法归类，将直接影响清关与退税。',
        fix: '补充完整的 10 位中国海关商品编码（前 6 位为国际通用 HS）。' });
    } else if (hsLen < 6) {
      issues.push({ rule: 'R01', sev: 'high', field: 'hs', title: 'HS 编码位数严重不足（' + hsLen + ' 位）',
        desc: '国际通用 HS 编码至少为 6 位，当前编码无法完成归类。',
        fix: '补全至 6 位国际编码，中国出口申报建议使用 10 位编码。' });
    } else if (hsLen < 10) {
      issues.push({ rule: 'R01', sev: 'high', field: 'hs', title: 'HS 编码为 ' + hsLen + ' 位，未达中国申报要求',
        desc: '中国出口报关通常需要 10 位商品编码，' + hsLen + ' 位编码只能对应国际 6 位层级，存在归类争议。',
        fix: '在 6 位基础上补充本国 10 位子目，例如 9405.21.00.00。' });
    }

    /* R02 金额勾稽 */
    if (isFinite(amount.value) && isFinite(unit.value) && isFinite(qty) && qty > 0) {
      const calc = unit.value * qty;
      const diff = Math.abs(calc - amount.value) / calc;
      if (diff > 0.005) {
        issues.push({ rule: 'R02', sev: 'high', field: 'amount',
          title: '金额与单价×数量不勾稽',
          desc: '单价 ' + unit.value.toFixed(2) + ' × 数量 ' + qty + ' = ' + calc.toFixed(2) +
            '，但发票总金额为 ' + amount.value.toFixed(2) + '，偏差 ' + (diff * 100).toFixed(2) + '%。',
          fix: '按 单价 × 数量 更正总金额为 ' + (amount.currency || unit.currency || 'USD') + ' ' + calc.toFixed(2) + '，或核实数量与单价。' });
      }
    } else if (!isFinite(amount.value)) {
      issues.push({ rule: 'R02', sev: 'mid', field: 'amount', title: '总金额未识别',
        desc: '缺少总金额字段，无法完成金额勾稽与收汇核销。',
        fix: '补充总金额并标注币种，例如 USD 22,200.00。' });
    }

    /* R03 毛重 / 净重 */
    if (isFinite(net) && isFinite(gross)) {
      if (gross < net) {
        issues.push({ rule: 'R03', sev: 'high', field: 'grossWeight',
          title: '毛重小于净重，重量逻辑异常',
          desc: '毛重 ' + gross + ' KGS 小于净重 ' + net + ' KGS，不符合物理常识，易被海关质疑申报真实性。',
          fix: '毛重应等于净重加包装重量，建议更正为 ≥ ' + net + ' KGS（通常上浮 5%–12%）。' });
      }
    }

    /* R04 日期逻辑 */
    if (invDate && etd) {
      if (invDate.getTime() > etd.getTime()) {
        issues.push({ rule: 'R04', sev: 'mid', field: 'invoiceDate',
          title: '发票日期晚于开船日',
          desc: '发票日期 ' + U.fmt.date(invDate) + ' 晚于计划开船日 ' + U.fmt.date(etd) + '，不符合先开票后装运的常规流程。',
          fix: '将发票日期调整至开船日之前，或核实 ETD 是否已延期。' });
      }
    } else if (!invDate && !etd) {
      issues.push({ rule: 'R04', sev: 'low', field: 'invoiceDate', title: '装运日期信息缺失',
        desc: '未识别到单据日期或计划开船日，无法校验时间逻辑。',
        fix: '补充 Invoice Date 与 ETD 字段。' });
    }

    /* R05 币种一致性 */
    if (fields.contractCurrency && fields.currency &&
        fields.contractCurrency.toUpperCase() !== fields.currency.toUpperCase()) {
      issues.push({ rule: 'R05', sev: 'high', field: 'currency',
        title: '申报币种与合同币种不一致',
        desc: '合同币种为 ' + fields.contractCurrency.toUpperCase() + '，单据申报币种为 ' + fields.currency.toUpperCase() + '，将影响收汇核销与退税。',
        fix: '统一为合同约定币种，或在合同中补充币种变更条款。' });
    }

    /* R06 贸易术语费用申报 */
    if (!terms) {
      issues.push({ rule: 'R06', sev: 'mid', field: 'terms', title: '贸易术语缺失',
        desc: '未识别到贸易术语（Incoterms），无法判断运费与保险的承担方。',
        fix: '补充贸易术语，例如 CIF Hamburg 或 FOB Ningbo。' });
    } else if (/CIF|CFR|CPT|CIP/.test(terms) && !/freight|insurance|运费|保费/i.test(rawText)) {
      issues.push({ rule: 'R06', sev: 'mid', field: 'terms',
        title: terms.split(' ')[0] + ' 术语下缺少运费/保费声明',
        desc: '单据使用 ' + terms + '，卖方承担运费' + (/CIF|CIP/.test(terms) ? '与保险费' : '') + '，但单据未列明相关金额。',
        fix: '在发票中单列 Freight 与 Insurance 金额，或改用 FOB/FCA 术语。' });
    }

    /* R07 目的港与买方国家 */
    if (pod && buyer) {
      let country = '';
      for (const key in PORT_COUNTRY) {
        if (pod.indexOf(key) !== -1) { country = PORT_COUNTRY[key]; break; }
      }
      if (country) {
        const names = [country].concat(Object.keys(COUNTRY_CN).filter((k) => COUNTRY_CN[k] === COUNTRY_CN[country]));
        const hit = names.some((n) => buyer.indexOf(n) !== -1);
        if (!hit) {
          issues.push({ rule: 'R07', sev: 'mid', field: 'pod',
            title: '目的港与买方所在国可能不一致',
            desc: '目的港指向 ' + (COUNTRY_CN[country] || country) + '，但买方名称未体现该国信息，存在第三方收货或转口贸易可能。',
            fix: '核实最终收货人；如为转口贸易，请在单据中注明实际收货人与最终目的地。' });
        }
      }
    }

    /* R08 单号格式 */
    if (fields.invoiceNo) {
      const no = fields.invoiceNo.replace(/\s/g, '');
      if (no.length < 6 || !/[A-Za-z]/.test(no) || !/\d/.test(no)) {
        issues.push({ rule: 'R08', sev: 'low', field: 'invoiceNo', title: '单据编号格式不规范',
          desc: '编号「' + fields.invoiceNo + '」过短或缺少字母/数字组合，不利于单证追溯。',
          fix: '采用「前缀-年份-流水号」格式，例如 INV-2026-0917。' });
      }
    }

    /* R09 原产国 */
    if (!fields.origin) {
      issues.push({ rule: 'R09', sev: 'mid', field: 'origin', title: '原产国信息缺失',
        desc: '缺少原产国声明，将影响优惠原产地证书申领与反倾销税率判定。',
        fix: '补充 Country of Origin，并与原产地证书保持一致。' });
    }

    /* R10 基础字段完整性 */
    const missing = [];
    if (!fields.qty) missing.push('数量');
    if (!fields.unitPrice) missing.push('单价');
    if (!fields.pol) missing.push('装运港');
    if (!fields.pod) missing.push('目的港');
    if (missing.length) {
      issues.push({ rule: 'R10', sev: 'mid', field: missing.length > 2 ? 'qty' : 'unitPrice',
        title: '关键字段不完整',
        desc: '缺少：' + missing.join('、') + '，将影响报关与单证一致性审核。',
        fix: '补充上述字段，确保与报关单、提单信息一致。' });
    }

    /* R11 贸易术语合法性 */
    if (terms) {
      const code = terms.split(/[\s,]/)[0];
      if (TERMS_WHITELIST.indexOf(code) === -1) {
        issues.push({ rule: 'R11', sev: 'low', field: 'terms', title: '贸易术语不在 Incoterms 2020 范围',
          desc: '识别到「' + code + '」，不属于标准贸易术语，可能为拼写错误。',
          fix: '使用 FOB / CFR / CIF / EXW / FCA / CPT / CIP / DAP / DPU / DDP 之一。' });
      }
    }

    /* R12 高价值申报提示 */
    if (isFinite(amount.value) && amount.value > 50000 && !/contract|合同/i.test(rawText)) {
      issues.push({ rule: 'R12', sev: 'low', field: 'amount', title: '高价值申报建议附合同',
        desc: '申报金额超过 5 万美元，海关可能要求提供合同或付汇凭证佐证真实交易。',
        fix: '随附销售合同关键页，并确保收汇路径与申报金额匹配。' });
    }

    const high = issues.filter((i) => i.sev === 'high').length;
    const mid = issues.filter((i) => i.sev === 'mid').length;
    const low = issues.filter((i) => i.sev === 'low').length;
    let score = 100 - high * 14 - mid * 7 - low * 2;
    score = U.clamp(Math.round(score), 25, 100);

    return { issues, score, counts: { high, mid, low } };
  }

  /* 对外接口 */
  docs.validate = function (text) {
    const fields = parse(text || '');
    const res = validate(fields, text || '');
    /* 评级统一走全站阈值：≥65 高风险 / 40–64 中风险 / <40 低风险 */
    const level = RB.scoring.level(res.score).name;
    return {
      fields,
      issues: res.issues,
      score: res.score,
      counts: res.counts,
      level: level
    };
  };

  /* ---------------- 渲染 ---------------- */
  function renderFields(result) {
    const host = U.$('#docFields');
    if (!host) return;
    const badMap = {};
    const SEV_RANK = { low: 1, mid: 2, high: 3 };
    result.issues.forEach((i) => {
      if (!badMap[i.field] || SEV_RANK[i.sev] > SEV_RANK[badMap[i.field]]) badMap[i.field] = i.sev;
    });

    const rows = FIELD_ORDER.filter((k) => result.fields[k] || badMap[k]).map((k) => {
      const sev = badMap[k];
      const val = result.fields[k] || '未识别';
      const flag = sev === 'high' ? '<span class="fr-flag bad">异常</span>'
        : sev === 'mid' ? '<span class="fr-flag warn">待核</span>'
          : sev === 'low' ? '<span class="fr-flag warn">提示</span>'
            : result.fields[k] ? '<span class="fr-flag ok">通过</span>' : '';
      return '<div class="field-row-item"><span class="fr-key">' + U.escape(FIELD_LABEL[k]) + '</span>' +
        '<span class="fr-val ' + (sev === 'high' ? 'err' : '') + '">' + U.escape(val) + '</span>' +
        flag + '</div>';
    });

    if (!rows.length) {
      host.innerHTML = '<div class="empty-state"><p>未从文本中抽取到结构化字段，请检查单据内容或使用示例。</p></div>';
      return;
    }
    host.innerHTML = rows.join('');
  }

  function renderIssues(result) {
    const wrap = U.$('#docIssues');
    const list = U.$('#docIssueList');
    const count = U.$('#docIssueCount');
    if (!wrap || !list) return;

    if (!result.issues.length) {
      wrap.hidden = true;
      list.innerHTML = '';
      return;
    }
    wrap.hidden = false;
    if (count) count.textContent = String(result.issues.length);
    const sevLabel = { high: '严重', mid: '警告', low: '提示' };
    const sevClass = { high: 'sev-high', mid: 'sev-mid', low: 'sev-low' };
    const tagClass = { high: 'high', mid: 'mid', low: 'low' };

    list.innerHTML = result.issues.map((i) =>
      '<div class="issue-item ' + sevClass[i.sev] + '">' +
      '<div class="issue-main">' +
      '<div class="issue-title">' + U.escape(i.title) +
      '<span class="sev-tag ' + tagClass[i.sev] + '">' + sevLabel[i.sev] + '</span>' +
      '<span class="issue-rule">' + i.rule + '</span></div>' +
      '<div class="issue-desc">' + U.escape(i.desc) + '</div>' +
      '<div class="issue-fix"><b>整改建议：</b>' + U.escape(i.fix) + '</div>' +
      '</div></div>'
    ).join('');
  }

  function renderScore(score) {
    const node = U.$('#docScore');
    if (!node) return;
    node.className = 'score-badge ' + (score >= 85 ? 'is-ok' : score >= 65 ? 'is-warn' : 'is-bad');
    node.innerHTML = '<span>' + score + '</span><small>合规分</small>';
  }

  function setMeta(result) {
    const meta = U.$('#docMeta');
    const chip = U.$('#docModeChip');
    if (meta) {
      const n = Object.keys(result.fields).length;
      meta.textContent = (state.fileName ? state.fileName + ' · ' : '') +
        '抽取 ' + n + ' 个字段 · ' + result.issues.length + ' 项校验问题 · ' + result.level;
    }
    if (chip && state.fileKind) {
      chip.textContent = state.fileKind === 'text' ? '文本解析' : '图片演示识别';
    }
  }

  function run(text, opts) {
    const o = opts || {};
    state.text = text;
    const result = docs.validate(text);
    state.fields = result.fields;
    state.issues = result.issues;
    state.score = result.score;
    docs.lastResult = result;

    renderFields(result);
    renderIssues(result);
    renderScore(result.score);
    setMeta(result);
    const fixBtn = U.$('#docFixBtn');
    if (fixBtn) fixBtn.disabled = result.issues.length === 0;

    if (!o.silent) {
      if (result.counts.high > 0) {
        U.toast('发现 ' + result.counts.high + ' 项严重问题，合规分 ' + result.score, 'warn', '校验完成');
      } else if (result.issues.length) {
        U.toast('发现 ' + result.issues.length + ' 项待核问题，合规分 ' + result.score, 'info', '校验完成');
      } else {
        U.toast('单据字段完整且逻辑一致，合规分 ' + result.score, 'ok', '校验通过');
      }
    }
    return result;
  }

  function loadSample(name) {
    const s = D.docSamples[name] || D.docSamples.invoice;
    const ta = U.$('#docText');
    if (ta) ta.value = s.text;
    state.fileName = s.name;
    state.fileKind = 'text';
    const prev = U.$('#docPreview');
    if (prev) { prev.hidden = true; prev.innerHTML = ''; }
    return run(s.text);
  }

  docs.loadSample = function (name) {
    RB.app.go('docs');
    return U.nextFrame().then(() => loadSample(name));
  };

  /* ---------------- 文件处理 ---------------- */
  function readFile(file) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      U.toast('文件超过 10MB，请压缩后重试', 'err');
      return;
    }
    state.fileName = file.name;
    const isText = /\.(txt|csv|md)$/i.test(file.name) || file.type === 'text/plain';
    const isImage = /^image\//.test(file.type);
    const isPdf = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name);
    const prev = U.$('#docPreview');

    if (isText) {
      state.fileKind = 'text';
      const reader = new FileReader();
      reader.onload = () => {
        const ta = U.$('#docText');
        if (ta) ta.value = String(reader.result).slice(0, 8000);
        if (prev) {
          prev.hidden = false;
          prev.innerHTML = fileCard(file.name, '文本文件 · ' + kb(file.size));
        }
        run(String(reader.result).slice(0, 8000));
      };
      reader.readAsText(file, 'utf-8');
      return;
    }

    state.fileKind = isImage ? 'image' : 'pdf';
    if (prev) {
      prev.hidden = false;
      if (isImage) {
        const r = new FileReader();
        r.onload = () => { prev.innerHTML = '<img src="' + r.result + '" alt="单据预览" />'; };
        r.readAsDataURL(file);
      } else {
        prev.innerHTML = fileCard(file.name, (isPdf ? 'PDF 文档' : '文件') + ' · ' + kb(file.size));
      }
    }

    const sample = D.docSamples.invoice;
    const ta = U.$('#docText');
    if (ta) ta.value = sample.text;
    U.toast('离线演示环境：图片/PDF 按商业发票模板抽取，可编辑文本后重新校验', 'info', '已载入识别文本');
    run(sample.text, { silent: true });
  }

  function kb(n) {
    return (n / 1024).toFixed(0) + ' KB';
  }

  function fileCard(name, meta) {
    return '<div class="file-card"><span class="fc-ic">' +
      '<svg viewBox="0 0 24 24" fill="none"><path d="M6 3.5h8l4.5 4.5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8.5 13h7M8.5 16.5h4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' +
      '</span><div><strong>' + U.escape(name) + '</strong><span>' + U.escape(meta) + '</span></div></div>';
  }

  /* ---------------- 整改清单 ---------------- */
  function buildChecklist() {
    const r = docs.lastResult;
    if (!r) return '';
    const lines = [];
    lines.push('【单证整改清单】' + (state.fileName || '未命名单据'));
    lines.push('合规评分：' + r.score + ' / 100（' + r.level + '）');
    lines.push('问题合计：' + r.issues.length + ' 项（严重 ' + r.counts.high + ' / 警告 ' + r.counts.mid + ' / 提示 ' + r.counts.low + '）');
    lines.push('');
    const sevLabel = { high: '严重', mid: '警告', low: '提示' };
    r.issues.forEach((i, idx) => {
      lines.push((idx + 1) + '. [' + sevLabel[i.sev] + '][' + i.rule + '] ' + i.title);
      lines.push('   问题：' + i.desc);
      lines.push('   整改：' + i.fix);
    });
    lines.push('');
    lines.push('复核要求：出运前由单证员与业务员双人交叉核对，重点检查 HS 编码、金额勾稽与币种一致性。');
    return lines.join('\n');
  }

  async function copyChecklist() {
    const text = buildChecklist();
    if (!text) { U.toast('请先运行校验', 'warn'); return; }
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      U.toast('整改清单已复制到剪贴板，可直接粘贴至工单系统', 'ok', '复制成功');
    } catch (err) {
      U.toast('浏览器未授予剪贴板权限，请在控制台查看内容', 'warn');
      console.log(text);
    }
    return text;
  }

  /* ---------------- 整改清单弹窗 ---------------- */
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* 降级到 execCommand */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  function openChecklist() {
    const text = buildChecklist();
    if (!text) { U.toast('请先上传单据或运行校验', 'warn'); return; }
    const modal = U.$('#checklistModal');
    const pre = U.$('#checklistText');
    const sub = U.$('#checklistSub');
    const r = docs.lastResult;
    if (!modal || !pre || !r) return;
    pre.textContent = text;
    if (sub) {
      sub.textContent = (state.fileName || '当前单据') + ' · 合规分 ' + r.score +
        ' · 共 ' + r.issues.length + ' 项待整改';
    }
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeChecklist() {
    const m = U.$('#checklistModal');
    if (m) m.hidden = true;
    document.body.style.overflow = '';
  }

  async function copyFromModal() {
    const pre = U.$('#checklistText');
    if (!pre) return;
    const ok = await copyText(pre.textContent);
    if (ok) U.toast('已复制到剪贴板，可直接粘贴至工单系统', 'ok', '复制成功');
    else U.toast('浏览器限制了剪贴板访问，请在弹窗内手动选择文本复制', 'warn');
  }

  function downloadChecklist() {
    const pre = U.$('#checklistText');
    if (!pre || !pre.textContent) return;
    try {
      const blob = new Blob([pre.textContent], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = '单证整改清单-' + U.fmt.date(new Date()) + '.txt';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      U.toast('已导出为文本文件', 'ok', '下载开始');
    } catch (e) {
      U.toast('当前浏览器不支持文件导出，请手动复制', 'warn');
    }
  }

  function bindChecklistModal() {
    const modal = U.$('#checklistModal');
    const close = U.$('#checklistClose');
    const dismiss = U.$('#checklistDismiss');
    const copy = U.$('#checklistCopy');
    const dl = U.$('#checklistDownload');
    if (close) close.addEventListener('click', closeChecklist);
    if (dismiss) dismiss.addEventListener('click', closeChecklist);
    if (copy) copy.addEventListener('click', copyFromModal);
    if (dl) dl.addEventListener('click', downloadChecklist);
    if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) closeChecklist(); });
  }

  /* 智能体校验结果同步到单据模块（不切换视图） */
  docs.silentApply = function (text, name) {
    if (!text) return null;
    const ta = U.$('#docText');
    if (ta) ta.value = text;
    state.fileName = name || '智能体导入单据';
    state.fileKind = 'text';
    const prev = U.$('#docPreview');
    if (prev) { prev.hidden = true; prev.innerHTML = ''; }
    return run(text, { silent: true });
  };

  docs.checklist = buildChecklist;
  docs.copyChecklist = copyChecklist;
  docs.openChecklist = openChecklist;
  docs.closeChecklist = closeChecklist;

  /* ---------------- 初始化 ---------------- */
  /* 空状态演示样例：CI 商业发票（HS 编码 7 位、金额大小写不一致） */
  const DEMO_CI = [
    'COMMERCIAL INVOICE',
    'Invoice No.: CI-2026-1130',
    'Invoice Date: 2026-12-01',
    'Seller: Ningbo Horizon Trading Co., Ltd.',
    'Buyer: Hamburg Import GmbH, Germany',
    'Currency: USD',
    'HS Code: 8471300',
    'Description: Tablet PC 10.1 inch',
    'Unit Price: USD 18.50',
    'Quantity: 1200 PCS',
    'Amount: USD 22,020.00',
    'Amount in Words: US DOLLARS TWENTY TWO THOUSAND TWO HUNDRED ONLY',
    'Net Weight: 3600 KGS',
    'Gross Weight: 3996 KGS',
    'Port of Loading: Ningbo, China',
    'Port of Discharge: Hamburg, Germany',
    'Terms: CIF',
    'Origin: China'
  ].join('\n');

  docs.init = function () {
    if (!U.$('#view-docs')) return;
    const drop = U.$('#docDrop');
    const input = U.$('#docFileInput');
    const ta = U.$('#docText');

    if (drop && input) {
      drop.addEventListener('click', () => input.click());
      input.addEventListener('change', () => {
        if (input.files && input.files[0]) readFile(input.files[0]);
        input.value = '';
      });
      ['dragenter', 'dragover'].forEach((ev) =>
        drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('is-drag'); }));
      ['dragleave', 'drop'].forEach((ev) =>
        drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('is-drag'); }));
      drop.addEventListener('drop', (e) => {
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) readFile(f);
      });
    }

    U.$$('.doc-samples [data-sample]').forEach((btn) => {
      btn.addEventListener('click', () => loadSample(btn.getAttribute('data-sample')));
    });

    const demoBtn = U.$('#docDemoBtn');
    if (demoBtn) {
      demoBtn.addEventListener('click', () => {
        if (ta) ta.value = DEMO_CI;
        state.fileName = 'CI 商业发票（演示样例）';
        state.fileKind = 'text';
        const prev = U.$('#docPreview');
        if (prev) { prev.hidden = true; prev.innerHTML = ''; }
        run(DEMO_CI);
        U.toast('已载入 CI 演示样例：HS 编码 7 位、金额大小写不一致', 'ok');
      });
    }

    const runBtn = U.$('#docRunBtn');
    if (runBtn) {
      runBtn.addEventListener('click', () => {
        if (!ta || !ta.value.trim()) { U.toast('请先上传单据或粘贴文本', 'warn'); return; }
        state.fileKind = state.fileKind || 'text';
        run(ta.value);
      });
    }

    const clearBtn = U.$('#docClearBtn');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        if (ta) ta.value = '';
        state.fileName = ''; state.fileKind = '';
        docs.lastResult = null;
        const prev = U.$('#docPreview');
        if (prev) { prev.hidden = true; prev.innerHTML = ''; }
        const fields = U.$('#docFields');
        if (fields) fields.innerHTML = '<div class="empty-state">' +
          '<svg viewBox="0 0 24 24" fill="none"><path d="M6 3.5h8l4.5 4.5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.5"/><path d="M8.5 13h7M8.5 16.5h4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>' +
          '<p>上传单据或选择示例后，此处展示抽取字段与校验结论</p></div>';
        const issues = U.$('#docIssues');
        if (issues) issues.hidden = true;
        renderScore('—');
        const sc = U.$('#docScore');
        if (sc) { sc.className = 'score-badge'; sc.innerHTML = '<span>—</span><small>合规分</small>'; }
        const meta = U.$('#docMeta');
        if (meta) meta.textContent = '尚未上传单据';
        const chip = U.$('#docModeChip');
        if (chip) chip.textContent = '离线解析';
        const fixBtn = U.$('#docFixBtn');
        if (fixBtn) fixBtn.disabled = true;
      });
    }

    const fixBtn = U.$('#docFixBtn');
    if (fixBtn) fixBtn.addEventListener('click', openChecklist);
    bindChecklistModal();
  };
})();