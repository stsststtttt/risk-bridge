/* ==========================================================
   订单风险报告（可视化 / 导出层）
   - 生成独立 A4 报告 HTML（含本地二维码、置信度、数据来源、评分口径）
   - 一键打印为 PDF；支持下载 HTML 报告
   - 1200×630 分享卡片（Canvas 本地绘制，运行时零网络请求）
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;
  const S = RB.scoring;
  const report = (RB.report = {});

  const SITE_URL = 'https://prismatic-cannoli-f9ada6.netlify.app/';

  function money(v, cur) {
    return (cur || 'USD') + ' ' + U.fmt.num(v, 0);
  }

  function shareUrl() {
    try {
      if (/^https?:/.test(location.protocol)) return location.origin + '/';
    } catch (e) { /* ignore */ }
    return SITE_URL;
  }

  /* 本地二维码（qrcode-generator，运行时无网络请求） */
  function qrSvg(text) {
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      return qr.createSvgTag({ cellSize: 3, margin: 2, scalable: true });
    } catch (e) { return ''; }
  }

  function qrDataUrl(text, cellSize, margin) {
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      return qr.createDataURL(cellSize || 6, margin == null ? 8 : margin);
    } catch (e) { return ''; }
  }

  function metricRows(metrics) {
    return (metrics || []).map((m) =>
      '<div class="rp-metric"><span>' + U.escape(m.label) + '</span><strong>' + U.escape(m.value) + '</strong></div>'
    ).join('');
  }

  function build(data) {
    const scan = data || {};
    const o = scan.order || {};
    const level = scan.level || S.level(scan.total);
    const scores = scan.scores || {};
    const conf = scan.confidence || { docs: 1, fx: 1, logistics: 1, policy: 1 };
    const eff = scan.effectiveWeights || S.effectiveWeights(conf);
    const contributions = scan.contributions || S.AGENTS.map((a) => ({
      key: a.key, name: a.short, color: a.color, weight: eff[a.key],
      score: scores[a.key], contribution: Math.round((scores[a.key] || 0) * eff[a.key] * 10) / 10
    }));
    const results = scan.results || [];
    const actions = scan.actions || [];
    const created = new Date();
    const qr = qrSvg(shareUrl());

    const scoreRows = contributions.map((c) => {
      const lv = S.level(c.score);
      return '<tr>' +
        '<td><i class="dot" style="background:' + c.color + '"></i>' + U.escape(c.name) + '</td>' +
        '<td>' + Math.round((c.weight || 0) * 100) + '%</td>' +
        '<td><strong>' + (c.score == null ? '—' : c.score) + '</strong></td>' +
        '<td>' + c.contribution + '</td>' +
        '<td><span class="lv" style="color:' + lv.color + ';background:' + lv.soft + '">' + lv.name + '</span></td>' +
        '</tr>';
    }).join('');

    const confRows = S.AGENTS.map((a) => {
      const c = conf[a.key] == null ? 1 : conf[a.key];
      return '<tr><td><i class="dot" style="background:' + a.color + '"></i>' + U.escape(a.short) + '</td>' +
        '<td>' + Math.round(S.WEIGHTS[a.key] * 100) + '%</td>' +
        '<td>' + Math.round(c * 100) + '%</td>' +
        '<td>' + Math.round((eff[a.key] || 0) * 100) + '%</td></tr>';
    }).join('');

    const detailBlocks = results.map((r) => {
      const lv = S.level(r.score);
      return '<section class="rp-agent">' +
        '<div class="rp-agent-head">' +
        '<h3><i class="dot" style="background:' + r.color + '"></i>' + U.escape(r.name) + '</h3>' +
        '<span class="lv" style="color:' + lv.color + ';background:' + lv.soft + '">' + lv.name + ' · ' + r.score + ' 分</span>' +
        '</div>' +
        '<p class="rp-sum">' + U.escape(r.summary || '') + '</p>' +
        '<div class="rp-metrics">' + metricRows(r.metrics) + '</div>' +
        (r.findings && r.findings.length
          ? '<h4>主要发现（命中 ' + r.findings.length + ' 条规则）</h4><ul>' + r.findings.slice(0, 4).map((f) =>
              '<li><b>' + U.escape(f.title) + '</b>：' + U.escape(f.desc) + '</li>').join('') + '</ul>'
          : '') +
        (r.actions && r.actions.length
          ? '<h4>处置建议</h4><ul>' + r.actions.slice(0, 3).map((a) =>
              '<li><b>' + U.escape(a.title) + '</b>：' + U.escape(a.desc) + '</li>').join('') + '</ul>'
          : '') +
        '</section>';
    }).join('');

    const actionRows = actions.length
      ? actions.map((a, i) =>
        '<div class="rp-action"><span class="rp-pri p' + (a.priority || 3) + '">P' + (a.priority || 3) + '</span>' +
        '<div><b>' + (i + 1) + '. ' + U.escape(a.title) + '</b><p>' + U.escape(a.desc) +
        '<span class="rp-src">来源：' + U.escape(a.agent || '综合研判') + '</span></p></div></div>'
      ).join('')
      : '<p class="rp-empty">该记录仅保留评分。请在订单工作台重新扫描以生成完整处置方案。</p>';

    return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" />' +
      '<title>订单风险报告 · ' + U.escape(o.orderNo || '未命名订单') + '</title>' +
      '<style>' + REPORT_CSS + '</style></head><body>' +
      '<header class="rp-head">' +
      '<div class="rp-brand"><div class="rp-logo">RB</div><div><strong>RiskBridge</strong><span>跨境多智能体风险报告</span></div></div>' +
      '<div class="rp-head-right">' +
      '<div class="rp-meta"><span>报告编号：RP-' + created.getTime().toString(36).toUpperCase() + '</span>' +
      '<span>生成时间：' + created.toLocaleString('zh-CN', { hour12: false }) + '</span>' +
      '<span>版本：v1.3</span></div>' +
      (qr ? '<div class="rp-qr">' + qr + '<span>扫码查看看板</span></div>' : '') +
      '</div></header>' +

      '<section class="rp-hero">' +
      '<div class="rp-score" style="--c:' + level.color + '">' +
      '<div class="rp-score-num">' + (scan.total == null ? '—' : scan.total) + '</div>' +
      '<div class="rp-score-lv" style="color:' + level.color + '">' + level.name + '</div>' +
      '<div class="rp-score-tip">订单综合风险分 / 100</div>' +
      '</div>' +
      '<div class="rp-order">' +
      '<h2>' + U.escape(o.orderNo || '未命名订单') + '</h2>' +
      '<div class="rp-grid">' +
      cell('买家国家', o.buyerCountry) + cell('产品品类', o.category) +
      cell('订单金额', money(o.amount, o.currency)) + cell('贸易术语', o.incoterm) +
      cell('结算方式', o.payment) + cell('结算周期', (o.paymentDays || 30) + ' 天') +
      '</div></div></section>' +

      '<section class="rp-block"><h2>一、四维风险评分（加权模型）</h2>' +
      '<p class="rp-note">综合风险分 = Σ（子智能体风险分 × 有效权重）。基准权重：单据 25%、汇率 30%、物流 25%、政策 20%；关键字段缺失时按置信度降权后重新归一。</p>' +
      '<table class="rp-table"><thead><tr><th>子智能体</th><th>有效权重</th><th>风险分</th><th>加权贡献</th><th>等级</th></tr></thead>' +
      '<tbody>' + scoreRows + '</tbody>' +
      '<tfoot><tr><td colspan="3">综合风险分</td><td colspan="2"><strong>' + (scan.total == null ? '—' : scan.total) + '</strong> / 100</td></tr></tfoot>' +
      '</table></section>' +

      '<section class="rp-block"><h2>二、智能体扫描明细</h2>' +
      (detailBlocks || '<p class="rp-empty">该记录仅保留评分，未保存扫描明细。</p>') +
      '</section>' +

      '<section class="rp-block"><h2>三、评分置信度与数据来源</h2>' +
      '<table class="rp-table"><thead><tr><th>子智能体</th><th>基准权重</th><th>置信度</th><th>归一后权重</th></tr></thead>' +
      '<tbody>' + confRows + '</tbody></table>' +
      '<p class="rp-note">置信度依据关键字段完整度计算：未提供单据文本时单据维置信度 60%（基准权重 0.25×0.6=0.15），其余三维按比例放大回 1.00。</p>' +
      '<p class="rp-note">数据来源：内置演示数据集（快照时间 2026-12-02 09:30）；汇率序列为内置演示快照，可替换真实接口；政策知识库内置 14 条；单据校验规则 12 条；全部评分由本地规则引擎生成，运行时零外部依赖、可完全离线演示。</p>' +
      '</section>' +

      '<section class="rp-block"><h2>四、评分口径</h2>' +
      '<p class="rp-note">分数范围 0–100，分数越高风险越高。评级阈值（全站唯一标准）：≥65 高风险 / 40–64 中风险 / &lt;40 低风险；单据维例外：合规分 &lt;40 计入“高风险单据”。</p>' +
      '<p class="rp-note">订单台账按每单最新版本统计：12 单、27 条扫描记录（含历史版本 v1–v5），平均综合风险 35 分，分布为高风险 3 单 / 中风险 2 单 / 低风险 7 单。</p>' +
      '</section>' +

      '<section class="rp-block rp-page-break"><h2>五、处置方案（按优先级）</h2>' + actionRows + '</section>' +

      '<footer class="rp-foot">' +
      '<p>本报告由 RiskBridge 多智能体风控系统自动生成，评分基于内置规则库、汇率数据集与政策知识库，仅用于风险辅助决策，不构成法律、税务或合规意见。</p>' +
      '<p>关键决策请以官方最新文件与专业机构意见为准 · RiskBridge v1.3</p>' +
      '</footer></body></html>';
  }

  function cell(label, value) {
    return '<div class="rp-cell"><span>' + U.escape(label) + '</span><strong>' + U.escape(value == null ? '—' : String(value)) + '</strong></div>';
  }

  /* 打开新窗口并唤起打印（选择「另存为 PDF」即可） */
  report.exportPDF = function (data) {
    if (!data) {
      U.toast('请先完成一次订单扫描', 'warn');
      return false;
    }
    const html = build(data);
    let win = null;
    try { win = window.open('', '_blank'); } catch (e) { win = null; }

    if (!win) {
      report.download(data);
      U.toast('浏览器拦截了新窗口，已下载 HTML 报告，可用浏览器打印为 PDF', 'warn');
      return false;
    }

    win.document.open();
    win.document.write(html);
    win.document.close();
    setTimeout(() => {
      try {
        win.focus();
        win.print();
      } catch (e) {
        U.toast('自动打印被拦截，请在报告页按 Ctrl/Cmd + P 保存为 PDF', 'warn');
      }
    }, 600);
    U.toast('已生成报告，在打印窗口选择「另存为 PDF」即可', 'ok', '报告已打开');
    return true;
  };

  /* 下载 HTML 报告 */
  report.download = function (data) {
    if (!data) return;
    const html = build(data);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '订单风险报告-' + ((data.order && data.order.orderNo) || 'order') + '-' + U.fmt.date(new Date()) + '.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    U.toast('HTML 报告已下载，可离线打开或打印为 PDF', 'ok');
  };

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  /* 1200×630 分享卡片（Canvas 本地绘制） */
  report.shareCard = function (data) {
    if (!data) { U.toast('请先完成一次订单扫描', 'warn'); return; }
    const scan = data.results ? data : RB.orchestrator.fromRecord(data);
    const o = scan.order || {};
    const level = scan.level || S.level(scan.total);
    const W = 1200;
    const H = 630;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const FONT = '"PingFang SC","Microsoft YaHei","Helvetica Neue",Arial,sans-serif';

    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0a1e30');
    g.addColorStop(1, '#123a56');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(88,169,234,0.12)';
    ctx.beginPath();
    ctx.arc(W - 80, -40, 320, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#8fc9f5';
    ctx.font = '700 32px ' + FONT;
    ctx.fillText('RiskBridge', 70, 84);
    ctx.fillStyle = 'rgba(232,241,248,0.7)';
    ctx.font = '400 18px ' + FONT;
    ctx.fillText('跨境风控中枢 · 多智能体风险报告', 70, 116);

    ctx.fillStyle = '#e8f1f8';
    ctx.font = '600 30px ' + FONT;
    ctx.fillText(o.orderNo || '未命名订单', 70, 190);
    ctx.fillStyle = 'rgba(232,241,248,0.65)';
    ctx.font = '400 17px ' + FONT;
    ctx.fillText((o.buyerCountry || '—') + ' · ' + (o.category || '—') + ' · ' +
      (o.currency || 'USD') + ' ' + U.fmt.num(o.amount, 0), 70, 222);

    ctx.fillStyle = level.color;
    ctx.font = '700 100px ' + FONT;
    ctx.fillText(String(scan.total == null ? '—' : scan.total), 70, 342);
    ctx.fillStyle = 'rgba(232,241,248,0.72)';
    ctx.font = '400 18px ' + FONT;
    ctx.fillText('综合风险分 / 100 · ' + level.name, 74, 376);

    (scan.contributions || []).forEach((c, i) => {
      const y = 424 + i * 40;
      ctx.fillStyle = 'rgba(232,241,248,0.75)';
      ctx.font = '400 16px ' + FONT;
      ctx.fillText(c.name, 70, y);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(160, y - 14, 320, 12);
      ctx.fillStyle = c.color || '#58a9ea';
      ctx.fillRect(160, y - 14, 320 * Math.max(0, Math.min(100, c.score || 0)) / 100, 12);
      ctx.fillStyle = '#e8f1f8';
      ctx.font = '600 16px ' + FONT;
      ctx.fillText(String(c.score == null ? '—' : c.score), 500, y);
    });

    ctx.fillStyle = 'rgba(232,241,248,0.45)';
    ctx.font = '400 14px ' + FONT;
    ctx.fillText('v1.3 · 内置演示数据集 · 快照 2026-12-02 09:30 · 运行时零外部依赖', 70, H - 36);

    const finish = () => {
      canvas.toBlob((blob) => {
        if (!blob) { U.toast('分享卡片生成失败', 'err'); return; }
        downloadBlob(blob, 'RiskBridge-分享卡片-' + (o.orderNo || 'order') + '.png');
        U.toast('分享卡片已生成（1200×630 PNG）', 'ok', '分享卡片');
      }, 'image/png');
    };

    const qrUrl = qrDataUrl(shareUrl(), 6, 8);
    if (!qrUrl) { finish(); return; }
    const img = new Image();
    img.onload = () => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(W - 252, 66, 184, 204);
      ctx.drawImage(img, W - 242, 76, 164, 164);
      ctx.fillStyle = 'rgba(232,241,248,0.7)';
      ctx.font = '400 13px ' + FONT;
      ctx.fillText('扫码查看实时看板', W - 238, 262);
      finish();
    };
    img.onerror = finish;
    img.src = qrUrl;
  };

  report.build = build;

  const REPORT_CSS = [
    '*{box-sizing:border-box}',
    'body{margin:0;padding:28px 34px 40px;font-family:"PingFang SC","Microsoft YaHei","Helvetica Neue",Arial,sans-serif;color:#0d2233;font-size:12px;line-height:1.7;background:#fff}',
    '.rp-head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0a1e30;padding-bottom:14px;margin-bottom:20px}',
    '.rp-brand{display:flex;gap:10px;align-items:center}',
    '.rp-logo{width:38px;height:38px;border-radius:9px;background:#0a1e30;color:#8fc9f5;display:grid;place-items:center;font-weight:700;font-size:14px}',
    '.rp-brand strong{display:block;font-size:16px}',
    '.rp-brand span{display:block;font-size:10px;color:#7b8c9d}',
    '.rp-head-right{display:flex;gap:14px;align-items:flex-start}',
    '.rp-meta{text-align:right;font-size:10px;color:#7b8c9d;display:flex;flex-direction:column;gap:3px}',
    '.rp-qr{text-align:center;font-size:8px;color:#8b9cad}',
    '.rp-qr svg{width:72px;height:72px;display:block;border:1px solid #e3eaf2;border-radius:6px;padding:2px;background:#fff;margin-bottom:3px}',
    '.rp-hero{display:flex;gap:22px;align-items:center;padding:18px;border:1px solid #e3eaf2;border-radius:12px;background:#fafcfe;margin-bottom:20px}',
    '.rp-score{width:150px;flex:none;text-align:center;padding:12px;border-radius:12px;border:1px solid #e3eaf2;background:#fff}',
    '.rp-score-num{font-size:40px;font-weight:700;letter-spacing:-1px;color:var(--c)}',
    '.rp-score-lv{font-weight:700;font-size:13px}',
    '.rp-score-tip{font-size:9.5px;color:#8b9cad;margin-top:2px}',
    '.rp-order{flex:1}',
    '.rp-order h2{font-size:16px;margin:0 0 10px}',
    '.rp-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 14px}',
    '.rp-cell span{display:block;font-size:9.5px;color:#8b9cad}',
    '.rp-cell strong{font-size:11.5px}',
    '.rp-block{margin-bottom:20px}',
    '.rp-block h2{font-size:13px;margin:0 0 8px;padding-left:8px;border-left:3px solid #1a66b0}',
    '.rp-note{font-size:10px;color:#7b8c9d;margin:0 0 10px}',
    '.rp-table{width:100%;border-collapse:collapse;font-size:11px}',
    '.rp-table th{background:#f1f5f9;text-align:left;padding:7px 9px;font-weight:600;color:#55677a;border-bottom:1px solid #e3eaf2}',
    '.rp-table td{padding:7px 9px;border-bottom:1px solid #eef2f7}',
    '.rp-table tfoot td{padding:9px;background:#fafcfe;font-weight:600}',
    '.dot{display:inline-block;width:7px;height:7px;border-radius:2px;margin-right:6px;vertical-align:middle}',
    '.lv{display:inline-block;padding:1px 7px;border-radius:20px;font-size:9.5px;font-weight:600}',
    '.rp-agent{border:1px solid #e3eaf2;border-radius:10px;padding:12px 14px;margin-bottom:10px;page-break-inside:avoid}',
    '.rp-agent-head{display:flex;justify-content:space-between;align-items:center}',
    '.rp-agent-head h3{font-size:12px;margin:0}',
    '.rp-sum{font-size:10.5px;color:#55677a;margin:6px 0}',
    '.rp-metrics{display:flex;flex-wrap:wrap;gap:6px}',
    '.rp-metric{padding:3px 8px;border-radius:5px;background:#f1f5f9;font-size:9.5px;color:#55677a}',
    '.rp-metric strong{margin-left:5px;color:#0d2233}',
    '.rp-agent h4{font-size:10.5px;margin:8px 0 3px;color:#1a66b0}',
    '.rp-agent ul{margin:0;padding-left:16px}',
    '.rp-agent li{font-size:10.5px;margin-bottom:2px}',
    '.rp-action{display:flex;gap:9px;padding:9px 0;border-bottom:1px dashed #e3eaf2;page-break-inside:avoid}',
    '.rp-pri{flex:none;width:26px;height:20px;border-radius:5px;display:grid;place-items:center;font-size:9px;font-weight:700;color:#fff}',
    '.p1{background:#c93b3b}.p2{background:#b8800a}.p3{background:#1a66b0}',
    '.rp-action b{font-size:11px}',
    '.rp-action p{margin:2px 0 0;font-size:10.5px;color:#55677a}',
    '.rp-src{display:block;font-size:9px;color:#8b9cad;margin-top:2px}',
    '.rp-empty{font-size:10.5px;color:#8b9cad}',
    '.rp-foot{border-top:1px solid #e3eaf2;padding-top:10px;font-size:9px;color:#8b9cad;line-height:1.7}',
    '.rp-page-break{page-break-before:always;break-before:page}',
    '@page{size:A4;margin:14mm 12mm}',
    '@media print{body{padding:0}.rp-block{break-inside:auto}.rp-agent,.rp-action{break-inside:avoid}.rp-page-break{page-break-before:always;break-before:page}}'
  ].join('');
})();