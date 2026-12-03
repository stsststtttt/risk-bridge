/* ==========================================================
   应用入口：视图路由与模块初始化

   路由说明：
   - HTTP(S) 环境：History 路由（/fx、/docs、/logistics、/policy）
     配合 server.py 的 SPA 兜底，直接访问或刷新路径均不会 404；
   - file:// 环境：自动降级为 hash 路由（#fx），双击 index.html 仍可用；
   - 资源全部为相对路径，<base href="./"> 保证子路径预览也能正确加载。
   ========================================================== */
(function () {
  'use strict';
  const RB = window.RB;
  const U = RB.utils;

  const VIEW_TITLE = {
    overview: '风险总览',
    order: '订单多智能体风控',
    fx: '汇率趋势预警',
    docs: '单据识别纠错',
    logistics: '物流风险筛查',
    policy: '政策知识库',
    assistant: 'AI 风控助手'
  };

  const VIEW_ROOT = {
    overview: '风控工作台',
    order: '风控工作台',
    fx: '风控工作台',
    docs: '风控工作台',
    logistics: '风控工作台',
    policy: '风控工作台',
    assistant: '智能体'
  };

  const app = (RB.app = {});
  let current = null;

  /* file:// 与 OBS 静态托管不支持 path 重写，自动降级 hash 路由 */
  const CAN_USE_HISTORY = /^https?:$/.test(location.protocol) && !window.RB_FORCE_HASH;

  /**
   * 计算应用所在目录，兼容：
   *   /                      -> /
   *   /fx                    -> /
   *   /preview/abc/          -> /preview/abc/
   *   /preview/abc/fx        -> /preview/abc/
   */
  function basePath() {
    let pathname;
    try {
      pathname = new URL(document.baseURI).pathname;
    } catch (e) {
      pathname = location.pathname;
    }
    if (!pathname.endsWith('/')) pathname = pathname.replace(/[^/]*$/, '');
    return pathname || '/';
  }

  function viewFromLocation() {
    const hash = (location.hash || '').replace(/^#\/?/, '').trim();
    if (VIEW_TITLE[hash]) return hash;

    const segments = location.pathname.split('/').filter(Boolean);
    const last = segments.length ? segments[segments.length - 1] : '';
    if (VIEW_TITLE[last]) return last;
    return 'overview';
  }

  function urlFor(view) {
    const base = basePath();
    return view === 'overview' ? base : base + view;
  }

  function syncUrl(view, replace) {
    const canonical = urlFor(view) + (location.search || '');
    try {
      if (CAN_USE_HISTORY) {
        const same = location.pathname + location.search === canonical && !location.hash;
        if (same) return;
        if (replace) history.replaceState({ view: view }, '', canonical);
        else history.pushState({ view: view }, '', canonical);
      } else if (location.hash !== '#' + view) {
        if (replace) {
          try { history.replaceState(null, '', '#' + view); }
          catch (e) { location.hash = view; }
        } else {
          location.hash = view;
        }
      }
    } catch (e) {
      /* 极端环境下回退 hash，不阻断页面使用 */
      try { location.hash = view; } catch (e2) { /* ignore */ }
    }
  }

  function refreshView() {
    if (current === 'fx' && RB.fx && RB.fx.refresh) RB.fx.refresh();
    else if (current === 'policy' && RB.policy && RB.policy.refresh) RB.policy.refresh();
    else if (current === 'logistics' && RB.logistics && RB.logistics.refresh) RB.logistics.refresh();
    else if (current === 'order' && RB.workbench && RB.workbench.refresh) RB.workbench.refresh();
    if (RB.charts && RB.charts.refreshAll) RB.charts.refreshAll();
  }

  function applyView(view, opts) {
    const o = opts || {};
    if (!VIEW_TITLE[view]) return;
    const target = U.$('#view-' + view);
    if (!target) return;

    if (view !== current) {
      U.$$('.view').forEach((v) => {
        const on = v.id === 'view-' + view;
        v.classList.toggle('is-active', on);
        v.setAttribute('aria-hidden', on ? 'false' : 'true');
      });
      U.$$('.nav-item[data-view]').forEach((n) => {
        const on = n.getAttribute('data-view') === view;
        n.classList.toggle('is-active', on);
        if (on) n.setAttribute('aria-current', 'page');
        else n.removeAttribute('aria-current');
      });

      const crumb = U.$('#crumbTitle');
      if (crumb) crumb.textContent = VIEW_TITLE[view];
      const crumbRoot = U.$('.crumb-root');
      if (crumbRoot) crumbRoot.textContent = VIEW_ROOT[view];

      document.title = VIEW_TITLE[view] + ' · RiskBridge 跨境风控中枢';
      current = view;
      closeSidebar();
      if (!o.keepScroll) window.scrollTo({ top: 0 });
      requestAnimationFrame(refreshView);
    } else if (!o.silent) {
      closeSidebar();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  app.go = function (view) {
    if (!VIEW_TITLE[view]) return;
    if (view === current) {
      closeSidebar();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    syncUrl(view, false);
    applyView(view);
  };

  app.current = function () { return current; };
  app.basePath = basePath;

  /* ---------------- 移动端侧栏 ---------------- */
  function openSidebar() {
    const s = U.$('#sidebar');
    const scrim = U.$('#sidebarScrim');
    if (s) s.classList.add('is-open');
    if (scrim) scrim.classList.add('is-on');
  }
  function closeSidebar() {
    const s = U.$('#sidebar');
    const scrim = U.$('#sidebarScrim');
    if (s) s.classList.remove('is-open');
    if (scrim) scrim.classList.remove('is-on');
  }

  function initSidebar() {
    const btn = U.$('#btnMenu');
    const scrim = U.$('#sidebarScrim');
    if (btn) btn.addEventListener('click', openSidebar);
    if (scrim) scrim.addEventListener('click', closeSidebar);
  }

  /* ---------------- 路由初始化 ---------------- */
  function initRoute() {
    const initial = viewFromLocation();

    /* 规范化地址：/index.html -> /，/#fx -> /fx，/docs 保持 */
    syncUrl(initial, true);
    applyView(initial, { silent: true, keepScroll: true });

    window.addEventListener('popstate', () => {
      applyView(viewFromLocation(), { silent: true, keepScroll: true });
    });

    window.addEventListener('hashchange', () => {
      const hash = (location.hash || '').replace(/^#\/?/, '').trim();
      if (!VIEW_TITLE[hash]) return;
      if (CAN_USE_HISTORY) {
        try {
          history.replaceState({ view: hash }, '', urlFor(hash) + (location.search || ''));
        } catch (e) { /* ignore */ }
      }
      applyView(hash, { silent: true, keepScroll: true });
    });
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    initSidebar();

    if (RB.knowledge) RB.knowledge.init();
    RB.panel.init();
    RB.overview.init();
    RB.fx.init();
    RB.docs.init();
    RB.logistics.init();
    RB.policy.init();
    RB.workbench.init();
    initRoute();

    /* 首屏图表在字体加载后重绘一次，避免宽度测量偏差 */
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (RB.charts && RB.charts.refreshAll) RB.charts.refreshAll();
      });
    }
    window.addEventListener('load', () => {
      if (RB.charts && RB.charts.refreshAll) RB.charts.refreshAll();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();