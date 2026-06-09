/*
 * app.js —— 启动器（src/app.js，任务 10.1，知识图谱 + wiki 重构版）
 * 设计「Architecture: 启动与路由流程」/「Components and Interfaces: Route_Controller」
 * 需求 1.3、2.1、10.1、10.2、10.4、10.5、13.1
 *
 * 职责：
 *   作为整个平台的运行时入口，将核心层（DataLoader / Registry / Router）与视图层
 *   （graphView / nodeWikiView / errorView）组装起来并启动。启动流程（bootstrap）：
 *
 *     1. 按 manifest 异步调用 DataLoader.loadAll(manifest) 将节点/边数据动态注入注册表。
 *        单文件加载失败/超时仅被 DataLoader / Registry 记录（故障隔离），不阻断其余文件，
 *        loadAll 不会因此 reject。
 *     2. 数据就绪后以注册表完整数据「首次渲染」全局图谱（graphView.render）——此时 Registry
 *        已有数据，首屏即带数据。维护 graphInitialized 标志，避免后续路由重复重建图谱。
 *     3. 注册三个路由视图回调到 Router（graph / node / notFound）。
 *     4. Router.start()：解析 location.hash 完成首屏渲染（空 → graph；#/graph?focus=<id> →
 *        graph + 聚焦；#/node/<id> → 打开词条并聚焦；非法 → notFound 回退图谱 + 提示）。
 *
 *   图谱首次渲染与深链接聚焦的时序（避免每次路由都重建图谱）：
 *     - bootstrap 先 graphView.render() 渲染一次全局图谱（graphInitialized=true）。
 *     - 'graph' 回调：确保图谱已初始化后，按 params.focus 决定——有 focus 则 graphView.focus(focus)
 *       聚焦该节点 + 打开词条；无 focus 则清除高亮 + 关闭词条（回到全局图谱默认态）。
 *     - 'node' 回调：确保图谱已初始化后调用 graphView.focus(nodeId)（深链接直接打开词条并聚焦）。
 *     - 'notFound' 回调：确保图谱已初始化 + 清除高亮/词条 + Toast 提示「无效路径」（需求 10.5）。
 *
 *   降级：图库不可用时 graphView.render 内部自行走「项目团 → 节点入口」列表降级（需求 13.1）；
 *   本启动器对所有 GigViz.* 依赖做存在性检查，任一缺失都安全降级、不抛异常。
 *
 * 运行时 / 测试双形态（与其余运行时模块一致）：
 *   - 运行时（浏览器，含 file://）：以「经典脚本」被 index.html 通过 <script src> 最后引入，
 *     执行下方 IIFE 后挂载到全局命名空间 GigViz.app（导出 bootstrap）。经典脚本不含顶层 ESM
 *     import/export（否则在 file:// 下整页解析失败），故此处不使用 ES export。
 *   - 测试（Vitest + jsdom）：通过 globalThis.GigViz.app 访问；同时提供 CommonJS module.exports。
 *     autoBoot 以「存在 #graph-canvas 容器」为前提——测试环境通常无该容器，故不会自动 bootstrap。
 */
(function (global) {
  "use strict";

  var GigViz = (global.GigViz = global.GigViz || {});

  /** index.html 中图谱画布容器 id（Graph_Renderer 绘制目标；降级列表亦渲染于此）。 */
  var GRAPH_CANVAS_ID = "graph-canvas";

  /** 图谱是否已首次渲染（避免后续 graph/node 路由重复重建图谱）。 */
  var graphInitialized = false;

  // ---------------------------------------------------------------------------
  // 运行环境 / DOM 工具
  // ---------------------------------------------------------------------------

  /** @returns {Document|null} 当前运行环境的 document；不可用时返回 null。 */
  function getDocument() {
    if (typeof document !== "undefined" && document) return document;
    return (global && global.document) || null;
  }

  /** 判断是否为可用于渲染的 DOM 元素。 */
  function isElement(node) {
    return !!node && typeof node === "object" && node.nodeType === 1;
  }

  /** @returns {Element|null} 取得图谱画布容器 #graph-canvas。 */
  function getGraphCanvas(doc) {
    return doc && typeof doc.getElementById === "function"
      ? doc.getElementById(GRAPH_CANVAS_ID)
      : null;
  }

  // ---------------------------------------------------------------------------
  // 运行时依赖访问器（延迟读取全局命名空间，缺失返回 null）
  // ---------------------------------------------------------------------------

  function getGraphView() {
    return (GigViz && GigViz.graphView) || null;
  }

  function getRouter() {
    return (GigViz && GigViz.Router) || null;
  }

  function getDataLoader() {
    return (GigViz && GigViz.DataLoader) || null;
  }

  function getErrorView() {
    return (GigViz && GigViz.errorView) || null;
  }

  function getGraphRenderer() {
    return (GigViz && GigViz.GraphRenderer) || null;
  }

  function getNodeWikiView() {
    return (GigViz && GigViz.nodeWikiView) || null;
  }

  function getWikiView() {
    return (GigViz && GigViz.wikiView) || null;
  }

  // ---------------------------------------------------------------------------
  // 模式切换（图谱模式 #graph-mode / Wiki 模式 #wiki-mode）
  // ---------------------------------------------------------------------------

  /** 当前模式：'graph' | 'wiki'。 */
  var currentMode = "graph";

  function getModeSwitch(doc) {
    return doc && typeof doc.getElementById === "function" ? doc.getElementById("mode-switch") : null;
  }
  function getGraphModeEl(doc) {
    return doc && typeof doc.getElementById === "function" ? doc.getElementById("graph-mode") : null;
  }
  function getWikiModeEl(doc) {
    return doc && typeof doc.getElementById === "function" ? doc.getElementById("wiki-mode") : null;
  }
  function getGraphToolbarEl(doc) {
    return doc && typeof doc.getElementById === "function" ? doc.getElementById("graph-toolbar") : null;
  }

  /** 同步模式切换按钮的选中态（.is-active + aria-selected）。 */
  function syncModeButtons(doc, mode) {
    var modeSwitch = getModeSwitch(doc);
    if (!modeSwitch || typeof modeSwitch.querySelectorAll !== "function") return;
    var btns = modeSwitch.querySelectorAll(".mode-switch__btn");
    for (var i = 0; i < btns.length; i++) {
      var btn = btns[i];
      var active = btn.getAttribute("data-mode") === mode;
      if (active) {
        btn.classList.add("is-active");
      } else {
        btn.classList.remove("is-active");
      }
      btn.setAttribute("aria-selected", active ? "true" : "false");
    }
  }

  /**
   * 切换到图谱模式：显示 #graph-mode 与图谱工具栏，隐藏 #wiki-mode，同步按钮态。
   * 切换后通知图谱重算尺寸（从隐藏切回时画布宽高可能需要重新 fit）。
   */
  function showGraphMode() {
    var doc = getDocument();
    if (!doc) return;
    var graphEl = getGraphModeEl(doc);
    var wikiEl = getWikiModeEl(doc);
    var toolbar = getGraphToolbarEl(doc);
    if (graphEl) graphEl.hidden = false;
    if (wikiEl) wikiEl.hidden = true;
    if (toolbar) toolbar.hidden = false;
    currentMode = "graph";
    syncModeButtons(doc, "graph");

    // 图谱模式下词条侧栏内的关联跳转恢复「联动图谱」语义。
    var nodeWikiView = getNodeWikiView();
    if (nodeWikiView && typeof nodeWikiView.setRelationNavMode === "function") {
      nodeWikiView.setRelationNavMode("graph");
    }

    // 从 wiki 模式切回时画布可能在隐藏期间尺寸为 0，需重算自适应。
    var renderer = getGraphRenderer();
    if (renderer && typeof renderer.resetView === "function") {
      var doFit = function () {
        try {
          renderer.resetView();
        } catch (e) {
          /* 重算尺寸失败不应阻断主流程 */
        }
      };
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(doFit);
      } else {
        doFit();
      }
    }
  }

  /** 切换到 Wiki 模式：显示 #wiki-mode，隐藏 #graph-mode 与图谱工具栏，同步按钮态。 */
  function showWikiMode() {
    var doc = getDocument();
    if (!doc) return;
    var graphEl = getGraphModeEl(doc);
    var wikiEl = getWikiModeEl(doc);
    var toolbar = getGraphToolbarEl(doc);
    if (graphEl) graphEl.hidden = true;
    if (wikiEl) wikiEl.hidden = false;
    if (toolbar) toolbar.hidden = true;
    currentMode = "wiki";
    syncModeButtons(doc, "wiki");

    // 进入 Wiki 模式：关闭图谱模式遗留的词条侧栏，避免两模式视觉残留叠加。
    var nodeWikiView = getNodeWikiView();
    if (nodeWikiView && typeof nodeWikiView.close === "function") {
      try {
        nodeWikiView.close();
      } catch (e) {
        /* 关闭词条失败不应阻断主流程 */
      }
    }
  }

  /** 渲染 Wiki 模式内容（目录树 + 可选打开某节点详情）。 */
  function renderWiki(params) {
    var wikiView = getWikiView();
    if (wikiView && typeof wikiView.render === "function") {
      wikiView.render(params || {});
    }
  }

  // ---------------------------------------------------------------------------
  // 图谱渲染与公共动作
  // ---------------------------------------------------------------------------

  /**
   * 渲染全局图谱。graphView.render 内部会自行解析 #graph-canvas 并在图库不可用时走降级列表，
   * 故此处尽力传入 #graph-canvas（解析不到则交由 graphView 自行解析）。
   * @param {{ focus?: string }} [params]
   */
  function renderGraph(params) {
    var graphView = getGraphView();
    if (!graphView || typeof graphView.render !== "function") return;
    var canvas = getGraphCanvas(getDocument());
    graphView.render(canvas || undefined, params || {});
    graphInitialized = true;
  }

  /** 确保全局图谱已首次渲染（首次进入 node/notFound 路由的防御性兜底）。 */
  function ensureGraphInitialized() {
    if (!graphInitialized) {
      renderGraph({});
    }
  }

  /** 清除图谱高亮并关闭词条侧栏（回到全局图谱默认态）；依赖缺失时安全跳过。 */
  function clearHighlightAndWiki() {
    var renderer = getGraphRenderer();
    if (renderer && typeof renderer.clearHighlight === "function") {
      try {
        renderer.clearHighlight();
      } catch (e) {
        /* 清除高亮失败不应阻断主流程 */
      }
    }
    var wikiView = getNodeWikiView();
    if (wikiView && typeof wikiView.close === "function") {
      try {
        wikiView.close();
      } catch (e) {
        /* 关闭词条失败不应阻断主流程 */
      }
    }
  }

  /** 聚焦到目标节点（图库可用时居中 + 高亮，并打开词条）；graphView 缺失时安全跳过。 */
  function focusNode(nodeId) {
    var graphView = getGraphView();
    if (
      graphView &&
      typeof graphView.focus === "function" &&
      typeof nodeId === "string" &&
      nodeId.length > 0
    ) {
      graphView.focus(nodeId);
    }
  }

  // ---------------------------------------------------------------------------
  // 路由视图回调
  // ---------------------------------------------------------------------------

  /**
   * 'graph' 路由：渲染/复用全局图谱。已初始化时不重建图谱——
   * 有 focus 则聚焦该节点（+ 打开词条）；无 focus 则清除高亮 + 关闭词条（需求 2.1、10.1、10.4）。
   * @param {{ focus?: string }} params
   */
  function handleGraphRoute(params) {
    showGraphMode();
    ensureGraphInitialized();
    var focus = params && params.focus;
    if (typeof focus === "string" && focus.length > 0) {
      focusNode(focus);
    } else {
      clearHighlightAndWiki();
    }
  }

  /**
   * 'node' 路由（深链接 #/node/<id>）：复用已渲染图谱，聚焦目标节点并打开其词条（需求 10.2）。
   * @param {{ nodeId?: string }} params
   */
  function handleNodeRoute(params) {
    showGraphMode();
    ensureGraphInitialized();
    focusNode(params && params.nodeId);
  }

  /**
   * 'wiki' 路由（#/wiki）：切到 Wiki 模式并渲染目录树（无选中节点时详情区显示引导）。
   */
  function handleWikiRoute() {
    showWikiMode();
    renderWiki({});
  }

  /**
   * 'wikiNode' 路由（深链接 #/wiki/node/<id>）：切到 Wiki 模式、渲染目录树并打开该节点详情。
   * @param {{ nodeId?: string }} params
   */
  function handleWikiNodeRoute(params) {
    showWikiMode();
    renderWiki({ nodeId: params && params.nodeId });
  }

  /**
   * 'notFound' 路由：回退到全局图谱（清除高亮/词条）并 Toast 提示「无效路径」（需求 10.5）。
   * 注：Router 在 notFound 未注册时也会回退到 graph 回调；此处显式注册以追加提示。
   */
  function handleNotFoundRoute() {
    showGraphMode();
    ensureGraphInitialized();
    clearHighlightAndWiki();
    var errorView = getErrorView();
    if (errorView && typeof errorView.showToast === "function") {
      errorView.showToast("无效路径", { type: "info" });
    }
  }

  /**
   * 将路由视图回调注册到 Router（graph / node / wiki / wikiNode / notFound）。
   * @param {object} Router
   */
  function registerRoutes(Router) {
    if (!Router || typeof Router.register !== "function") return;
    Router.register("graph", function (params) {
      handleGraphRoute(params || {});
    });
    Router.register("node", function (params) {
      handleNodeRoute(params || {});
    });
    Router.register("wiki", function () {
      handleWikiRoute();
    });
    Router.register("wikiNode", function (params) {
      handleWikiNodeRoute(params || {});
    });
    Router.register("notFound", function () {
      handleNotFoundRoute();
    });
  }

  /**
   * 绑定模式切换按钮（#mode-switch 内的 .mode-switch__btn）：点击 → 导航到 #/graph 或 #/wiki，
   * 实际模式显隐由对应路由回调驱动（保持「路由是唯一事实来源」）。
   */
  function bindModeSwitch() {
    var doc = getDocument();
    if (!doc) return;
    var modeSwitch = getModeSwitch(doc);
    if (!modeSwitch || typeof modeSwitch.addEventListener !== "function") return;
    modeSwitch.addEventListener("click", function (ev) {
      var target = ev && ev.target;
      // 向上查找带 data-mode 的按钮（兼容点击按钮内文本节点）。
      while (target && target !== modeSwitch && (typeof target.getAttribute !== "function" || !target.getAttribute("data-mode"))) {
        target = target.parentNode;
      }
      if (!target || target === modeSwitch || typeof target.getAttribute !== "function") return;
      var mode = target.getAttribute("data-mode");
      if (mode !== "graph" && mode !== "wiki") return;
      var Router = getRouter();
      if (Router && typeof Router.navigate === "function") {
        Router.navigate({ view: mode === "wiki" ? "wiki" : "graph", params: {} });
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 数据加载
  // ---------------------------------------------------------------------------

  /** 解析数据清单：优先 options.manifest，其次 window.GIGVIZ_MANIFEST。 */
  function resolveManifest(options) {
    if (options && options.manifest) return options.manifest;
    return (global && global.GIGVIZ_MANIFEST) || null;
  }

  /**
   * 按 manifest 异步加载全部节点/边数据入注册表。
   * loadAll 内部已对单文件失败做故障隔离（不会 reject）；此处仍兜底捕获异常，
   * 保证无论加载成功与否都能继续渲染图谱并启动路由（需求 1.3、13.1）。
   * @param {object} [options]
   * @returns {Promise<{loaded: string[], failed: Array<{path: string, reason: string}>}>}
   */
  function loadData(options) {
    var DataLoader = getDataLoader();
    var manifest = resolveManifest(options);
    if (DataLoader && typeof DataLoader.loadAll === "function" && manifest) {
      return DataLoader.loadAll(
        manifest,
        options && options.timeoutMs,
        options && options.loaderOptions
      ).then(
        function (report) {
          return report || { loaded: [], failed: [] };
        },
        function (err) {
          return {
            loaded: [],
            failed: [
              {
                path: "(loadAll)",
                reason: err && err.message ? err.message : String(err),
              },
            ],
          };
        }
      );
    }
    return Promise.resolve({ loaded: [], failed: [] });
  }

  // ---------------------------------------------------------------------------
  // 启动入口
  // ---------------------------------------------------------------------------

  /**
   * 启动平台：加载数据 → 首次渲染图谱 → 注册路由回调 → 启动路由（解析 hash 完成首屏）。
   *
   * @param {{
   *   manifest?: object,        // 覆盖数据清单（默认取 window.GIGVIZ_MANIFEST）
   *   timeoutMs?: number,       // 单文件加载超时（透传 DataLoader.loadAll）
   *   loaderOptions?: object    // 透传 DataLoader.loadAll 的 options（如注入 loadScript，便于测试）
   * }} [options]
   * @returns {Promise<{loaded: string[], failed: Array<{path: string, reason: string}>}>}
   *          数据加载报告（始终兑现，不会因加载失败而 reject）。
   */
  function bootstrap(options) {
    options = options || {};
    // 每次 bootstrap 视为一次全新启动（便于测试隔离）。
    graphInitialized = false;

    return loadData(options).then(function (report) {
      // 1) 数据就绪后以完整数据首次渲染全局图谱（首屏即带数据；图库不可用时内部降级）。
      renderGraph({});

      // 1.5) 启用响应式：设置初始布局档位并监听 resize 跨断点切换（需求 11.4）。
      var responsive = GigViz && GigViz.responsive;
      if (responsive && typeof responsive.watchResize === "function") {
        try {
          responsive.watchResize();
        } catch (e) {
          /* 响应式启用失败不应阻断主流程 */
        }
      }

      // 1.6) 启用主视图可拖拽分隔条（图谱画布 ↔ 词条侧栏 左右宽度调节）。
      var splitter = GigViz && GigViz.splitter;
      if (splitter && typeof splitter.start === "function") {
        try {
          splitter.start();
        } catch (e) {
          /* 分隔条启用失败不应阻断主流程 */
        }
      }

      // 2) 注册路由视图回调（graph / node / wiki / wikiNode / notFound）。
      var Router = getRouter();
      registerRoutes(Router);

      // 2.5) 绑定模式切换按钮（图谱模式 / Wiki 模式）。
      bindModeSwitch();

      // 3) 启动路由：解析 location.hash 完成首屏（含深链接 #/graph?focus / #/node/<id> / #/wiki[...]）。
      if (Router && typeof Router.start === "function") {
        Router.start();
      }

      return report;
    });
  }

  /**
   * 自动启动守卫：仅当存在 #graph-canvas 容器时才启动（浏览器打开 index.html 的场景）。
   * 测试环境（jsdom）通常无该容器，故不会自动执行；任何异常都被吞掉，确保导入本文件不报错。
   */
  function autoBoot() {
    try {
      var doc = getDocument();
      if (!doc || !isElement(getGraphCanvas(doc))) return;
      bootstrap();
    } catch (e) {
      /* 自动启动失败不应导致脚本加载报错 */
    }
  }

  var app = {
    bootstrap: bootstrap,
    // 兼容别名：部分调用方/测试以 init 命名启动入口。
    init: bootstrap,
  };

  // 运行时：挂载到全局 GigViz 命名空间（经典脚本，file:// 兼容）。
  GigViz.app = app;

  // 浏览器运行时：DOM 就绪后在存在 #graph-canvas 时自动启动（带容器存在性守卫）。
  if (typeof document !== "undefined" && document) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", autoBoot);
    } else {
      autoBoot();
    }
  }

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本与 ESM 测试下 module 未定义将跳过。
  if (typeof module !== "undefined" && module.exports) {
    module.exports = app;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
