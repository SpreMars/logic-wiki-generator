/*
 * graphView.js —— 全局图谱视图 + 工具栏 + 图库降级（src/views/graphView.js）
 * 任务 7.8 / 设计「Components and Interfaces: graphView」、需求 2/3/4/5/8/9/13。
 *
 * 职责：
 *   作为「全局知识图谱」视图的装配层：从 Registry 读取节点/边数据，驱动 Graph_Renderer
 *   渲染图谱、装配工具栏（搜索 / 项目展开收起 / 五类关系开关 / 缩放 / 重置 / 图例），并把
 *   图谱交互事件（节点点击、团点击、空白点击）转译为「高亮 + 词条侧栏 + 路由同步」三件事。
 *   graphView 仅依赖 render/graph.js 的封装接口，不直接触碰 Cytoscape API，便于在图库不可用
 *   （或 jsdom 下完整 init 失败）时降级为列表视图（需求 13）。
 *
 *   render(container, params)：
 *     - 图库可用且画布初始化成功 → 渲染图谱 + 工具栏，绑定三类事件；params.focus 存在时聚焦该节点。
 *     - 图库不可用，或 cytoscape 完整 init 在当前环境（如 jsdom）返回 null →
 *       调用 errorView.renderGraphFallback 渲染「项目团 → 功能节点入口」列表，点击入口仍可打开词条。
 *   focus(nodeId)：供深链接（#/graph?focus / #/node/<id>）与词条关联点击调用——
 *     聚焦图谱到目标节点（图库可用时）+ 打开该节点词条；目标不存在时仅 Toast 提示、不改变视图。
 *
 * 安全：所有外部文案一律以 textContent 写入，不使用 innerHTML（沿用早期安全约定）。
 *
 * 运行时 / 测试双形态（与 registry.js / nodeWikiView.js / errorView.js 一致）：
 *   - 运行时（浏览器，含 file://）：以「经典脚本」被 index.html 通过 <script src> 引入，
 *     执行下方 IIFE 后挂载到全局命名空间 `GigViz.graphView`。经典脚本不含顶层 ESM
 *     import/export（否则在 file:// 下整页解析失败），故此处不使用 ES export。
 *   - 测试（Vitest + jsdom / 纯 node）：以副作用导入加载本文件后通过
 *     `globalThis.GigViz.graphView` 访问被测逻辑；同时提供 CommonJS module.exports 互操作。
 *
 * 依赖（运行时从全局命名空间延迟读取，规避脚本加载顺序问题；缺失时安全降级不抛）：
 *   - GigViz.Registry：getNodes() / getEdges() / getProjects() / getNode(id)
 *   - GigViz.GraphRenderer：isAvailable / init / applyStyle / runLayout / expandCluster /
 *       collapseCluster / isExpanded / focusNode / highlightNeighbors / clearHighlight /
 *       setRelationVisible / zoomIn / zoomOut / resetView / on / destroy / EDGE_TYPES / EDGE_STYLE_SPEC
 *   - GigViz.nodeWikiView：render(container,{nodeId}) / close()
 *   - GigViz.errorView：renderGraphFallback(container, projects, {onSelectNode, message}) / showToast
 *   - GigViz.Router：navigate(route)
 */
(function (global) {
  "use strict";

  var GigViz = (global.GigViz = global.GigViz || {});

  // index.html 中的固定容器 id（设计「容器结构」/ 任务 1.1 预置）。
  var GRAPH_CANVAS_ID = "graph-canvas";
  var GRAPH_TOOLBAR_ID = "graph-toolbar";
  var WIKI_PANEL_ID = "wiki-panel";

  /** 五类关系边类型与展示元信息（颜色由 GraphRenderer.EDGE_STYLE_SPEC 提供，缺失时用本地兜底）。 */
  var RELATION_META = {
    call: { label: "调用/依赖", lineDesc: "实线 · 有向" },
    flow: { label: "业务流上下游", lineDesc: "虚线 · 有向" },
    "fe-be": { label: "前后端对应", lineDesc: "实线 · 有向" },
    data: { label: "数据/领域共享", lineDesc: "实线 · 无向" },
    module: { label: "同模块归属", lineDesc: "点线 · 无向" },
  };
  /** 关系类型遍历顺序（与 RELATION_META 一致，作为 EDGE_TYPES 不可用时的兜底）。 */
  var RELATION_ORDER = ["call", "flow", "fe-be", "data", "module"];
  /** 边颜色兜底（与 graph.js 的 EDGE_STYLE_SPEC 保持一致）。 */
  var FALLBACK_EDGE_COLORS = {
    call: "#f97316",
    flow: "#8b5cf6",
    "fe-be": "#06b6d4",
    data: "#22c55e",
    module: "#94a3b8",
  };

  // ---------------------------------------------------------------------------
  // 运行时依赖访问器（延迟读取全局命名空间，缺失返回 null）
  // ---------------------------------------------------------------------------

  function getDocument() {
    if (typeof document !== "undefined" && document) return document;
    return (global && global.document) || null;
  }

  function getRegistry() {
    return (GigViz && GigViz.Registry) || null;
  }

  function getGraphRenderer() {
    return (GigViz && GigViz.GraphRenderer) || null;
  }

  function getNodeWikiView() {
    return (GigViz && GigViz.nodeWikiView) || null;
  }

  function getErrorView() {
    return (GigViz && GigViz.errorView) || null;
  }

  function getRouter() {
    return (GigViz && GigViz.Router) || null;
  }

  // ---------------------------------------------------------------------------
  // DOM 辅助
  // ---------------------------------------------------------------------------

  function isElement(node) {
    return !!node && typeof node === "object" && node.nodeType === 1;
  }

  function clearContainer(container) {
    while (container && container.firstChild) {
      container.removeChild(container.firstChild);
    }
  }

  /**
   * 创建带类名与（可选）文本的元素；文本一律以 textContent 写入。
   * @param {Document} doc
   * @param {string} tag
   * @param {string} [className]
   * @param {string} [text]
   * @returns {Element}
   */
  function el(doc, tag, className, text) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  /**
   * 解析图谱画布容器：container 本身即画布则直接用；否则在文档中查 #graph-canvas；
   * 都不可用时退回 container（尽力而为，便于测试传入任意容器）。
   * @param {Element} container render 收到的容器
   * @param {Document} doc
   * @returns {Element|null}
   */
  function resolveCanvas(container, doc) {
    if (isElement(container) && container.id === GRAPH_CANVAS_ID) return container;
    if (doc && typeof doc.getElementById === "function") {
      var byId = doc.getElementById(GRAPH_CANVAS_ID);
      if (isElement(byId)) return byId;
    }
    return isElement(container) ? container : null;
  }

  /** 解析工具栏容器（#graph-toolbar）；不存在返回 null（无工具栏时图谱仍可交互）。 */
  function resolveToolbar(doc) {
    if (doc && typeof doc.getElementById === "function") {
      var el = doc.getElementById(GRAPH_TOOLBAR_ID);
      if (isElement(el)) return el;
    }
    return null;
  }

  /** 解析词条侧栏容器（#wiki-panel）；不存在返回 null。 */
  function resolveWikiPanel(doc) {
    if (doc && typeof doc.getElementById === "function") {
      var el = doc.getElementById(WIKI_PANEL_ID);
      if (isElement(el)) return el;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // 数据读取
  // ---------------------------------------------------------------------------

  /** 从注册表读取节点数组（缺失时返回空数组）。 */
  function readNodes() {
    var registry = getRegistry();
    if (registry && typeof registry.getNodes === "function") {
      var nodes = registry.getNodes();
      if (Array.isArray(nodes)) return nodes;
    }
    return [];
  }

  /** 从注册表读取（已对账过滤的）边数组（缺失时返回空数组）。 */
  function readEdges() {
    var registry = getRegistry();
    if (registry && typeof registry.getEdges === "function") {
      var edges = registry.getEdges();
      if (Array.isArray(edges)) return edges;
    }
    return [];
  }

  /**
   * 组装降级列表所需的「项目团 → 节点入口」结构：按 getProjects() 分组，
   * 每组 nodes 取该项目的节点 { id, name }（供 errorView.renderGraphFallback）。
   * @returns {Array<{project:string, name:string, nodes:Array<{id:string,name:string}>}>}
   */
  function buildFallbackProjects() {
    var registry = getRegistry();
    var nodes = readNodes();
    var projectIds =
      registry && typeof registry.getProjects === "function" ? registry.getProjects() : [];
    if (!Array.isArray(projectIds)) projectIds = [];

    var groups = [];
    for (var i = 0; i < projectIds.length; i++) {
      var projectId = projectIds[i];
      var groupNodes = [];
      for (var j = 0; j < nodes.length; j++) {
        var n = nodes[j];
        if (n && n.project === projectId && typeof n.id === "string" && n.id.length > 0) {
          groupNodes.push({ id: n.id, name: n.name || n.id });
        }
      }
      groups.push({ project: projectId, name: projectId, nodes: groupNodes });
    }
    return groups;
  }

  // ---------------------------------------------------------------------------
  // 交互转译：图谱事件 → 高亮 / 词条 / 路由
  // ---------------------------------------------------------------------------

  /** 打开（或切换）目标节点的词条侧栏。 */
  function openWiki(nodeId) {
    var doc = getDocument();
    var wikiView = getNodeWikiView();
    var panel = resolveWikiPanel(doc);
    if (wikiView && typeof wikiView.render === "function" && isElement(panel)) {
      wikiView.render(panel, { nodeId: nodeId });
    }
  }

  /** 关闭词条侧栏。 */
  function closeWiki() {
    var wikiView = getNodeWikiView();
    if (wikiView && typeof wikiView.close === "function") {
      wikiView.close();
    }
  }

  /** 同步路由 hash（无 Router 时安全跳过）。 */
  function navigate(route) {
    var router = getRouter();
    if (router && typeof router.navigate === "function") {
      router.navigate(route);
    }
  }

  /**
   * 节点点击：高亮该节点及邻居 + 打开词条 + 同步路由到 #/node/<id>（需求 4.1、4.2、7.4、10.1）。
   * @param {string} nodeId
   */
  function handleNodeTap(nodeId) {
    var renderer = getGraphRenderer();
    if (renderer && typeof renderer.highlightNeighbors === "function") {
      renderer.highlightNeighbors(nodeId);
    }
    openWiki(nodeId);
    navigate({ view: "node", params: { nodeId: nodeId } });
  }

  /**
   * 项目团点击：展开 ↔ 收起切换（需求 3.2、3.3）。
   * @param {string} projectId
   */
  function handleClusterTap(projectId) {
    var renderer = getGraphRenderer();
    if (!renderer) return;
    var expanded =
      typeof renderer.isExpanded === "function" ? renderer.isExpanded(projectId) : false;
    if (expanded) {
      if (typeof renderer.collapseCluster === "function") renderer.collapseCluster(projectId);
    } else {
      if (typeof renderer.expandCluster === "function") renderer.expandCluster(projectId);
    }
  }

  /**
   * 空白点击：清除高亮 + 关闭词条 + 回到 #/graph（需求 4.3、10.1）。
   */
  function handleBackgroundTap() {
    var renderer = getGraphRenderer();
    if (renderer && typeof renderer.clearHighlight === "function") {
      renderer.clearHighlight();
    }
    closeWiki();
    navigate({ view: "graph", params: {} });
  }

  /** 绑定三类封装事件到 Graph_Renderer。 */
  function bindGraphEvents(renderer) {
    if (!renderer || typeof renderer.on !== "function") return;
    renderer.on("node:tap", handleNodeTap);
    renderer.on("cluster:tap", handleClusterTap);
    renderer.on("bg:tap", handleBackgroundTap);
  }

  // ---------------------------------------------------------------------------
  // 搜索
  // ---------------------------------------------------------------------------

  /**
   * 按名称检索节点：不区分大小写、包含匹配；返回首个命中节点或 null。
   * @param {string} query
   * @returns {object|null}
   */
  function findNodeByName(query) {
    if (typeof query !== "string") return null;
    var needle = query.trim().toLowerCase();
    if (needle.length === 0) return null;
    var nodes = readNodes();
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var name = node && typeof node.name === "string" ? node.name : "";
      if (name.toLowerCase().indexOf(needle) !== -1) {
        return node;
      }
    }
    return null;
  }

  /**
   * 处理搜索提交：命中 → focus(命中节点 id)；未命中 → Toast「未找到匹配节点」，视图不变
   * （需求 8.2、8.3）。空查询忽略。
   * @param {string} query
   */
  function handleSearch(query) {
    if (typeof query !== "string" || query.trim().length === 0) return;
    var node = findNodeByName(query);
    if (node && typeof node.id === "string") {
      focus(node.id);
    } else {
      var errorView = getErrorView();
      if (errorView && typeof errorView.showToast === "function") {
        errorView.showToast("未找到匹配节点", { type: "info" });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 工具栏装配
  // ---------------------------------------------------------------------------

  /** 搜索框（input + 提交按钮；表单 submit 兼容回车提交，需求 8.1）。 */
  function buildSearchBox(doc) {
    var form = el(doc, "form", "graph-toolbar__search");
    form.setAttribute("role", "search");

    var input = el(doc, "input", "graph-toolbar__search-input");
    input.type = "search";
    input.placeholder = "搜索节点名称…";
    input.setAttribute("aria-label", "搜索节点名称");

    var button = el(doc, "button", "graph-toolbar__search-btn", "搜索");
    button.type = "submit";

    form.appendChild(input);
    form.appendChild(button);

    form.addEventListener("submit", function (evt) {
      if (evt && typeof evt.preventDefault === "function") evt.preventDefault();
      handleSearch(input.value);
    });

    return form;
  }

  /** 项目筛选：每个项目一个带颜色样块的复选框，控制该项目节点的显隐（Obsidian「颜色组」式）。 */
  function buildClusterControls(doc) {
    var fieldset = el(doc, "fieldset", "graph-toolbar__projects");
    fieldset.appendChild(el(doc, "legend", "graph-toolbar__projects-legend", "项目"));

    var registry = getRegistry();
    var projects =
      registry && typeof registry.getProjects === "function" ? registry.getProjects() : [];
    if (!Array.isArray(projects)) projects = [];

    var renderer = getGraphRenderer();
    var colorSpec =
      (renderer && renderer.PROJECT_STYLE_SPEC) || {};

    for (var i = 0; i < projects.length; i++) {
      var project = projects[i];
      var label = el(doc, "label", "graph-toolbar__project");
      label.setAttribute("data-project", project);

      var checkbox = el(doc, "input", "graph-toolbar__project-checkbox");
      checkbox.type = "checkbox";
      checkbox.checked = true;
      checkbox.value = project;

      var swatch = el(doc, "span", "graph-toolbar__project-swatch");
      var spec = colorSpec[project];
      swatch.style.backgroundColor = spec && spec.color ? spec.color : "#64748b";

      label.appendChild(checkbox);
      label.appendChild(swatch);
      label.appendChild(el(doc, "span", "graph-toolbar__project-text", project));

      (function (proj, box) {
        box.addEventListener("change", function () {
          var r = getGraphRenderer();
          if (r && typeof r.setProjectVisible === "function") {
            r.setProjectVisible(proj, box.checked);
          }
        });
      })(project, checkbox);

      fieldset.appendChild(label);
    }
    return fieldset;
  }

  /** 取得关系类型遍历顺序（优先 GraphRenderer.EDGE_TYPES）。 */
  function getEdgeTypes() {
    var renderer = getGraphRenderer();
    if (renderer && Array.isArray(renderer.EDGE_TYPES) && renderer.EDGE_TYPES.length > 0) {
      return renderer.EDGE_TYPES;
    }
    return RELATION_ORDER;
  }

  /** 取得某关系类型的展示颜色（优先 GraphRenderer.EDGE_STYLE_SPEC）。 */
  function colorOfType(type) {
    var renderer = getGraphRenderer();
    if (renderer && renderer.EDGE_STYLE_SPEC && renderer.EDGE_STYLE_SPEC[type]) {
      return renderer.EDGE_STYLE_SPEC[type].color;
    }
    return FALLBACK_EDGE_COLORS[type] || "#94a3b8";
  }

  /**
   * 五类关系开关（复选框，默认开启；切换 → GraphRenderer.setRelationVisible，需求 5.3/5.4/5.5）。
   */
  function buildRelationToggles(doc) {
    var fieldset = el(doc, "fieldset", "graph-toolbar__relations");
    fieldset.appendChild(el(doc, "legend", "graph-toolbar__relations-legend", "关系类型"));

    var types = getEdgeTypes();
    for (var i = 0; i < types.length; i++) {
      var type = types[i];
      var meta = RELATION_META[type] || { label: type };

      var label = el(doc, "label", "graph-toolbar__relation");
      label.setAttribute("data-relation-type", type);

      var checkbox = el(doc, "input", "graph-toolbar__relation-checkbox");
      checkbox.type = "checkbox";
      checkbox.checked = true;
      checkbox.value = type;

      // 颜色样块（兼作图例提示）
      var swatch = el(doc, "span", "graph-toolbar__relation-swatch");
      swatch.style.backgroundColor = colorOfType(type);

      label.appendChild(checkbox);
      label.appendChild(swatch);
      label.appendChild(el(doc, "span", "graph-toolbar__relation-text", meta.label));

      // 闭包捕获当前 type
      (function (relationType, box) {
        box.addEventListener("change", function () {
          var renderer = getGraphRenderer();
          if (renderer && typeof renderer.setRelationVisible === "function") {
            renderer.setRelationVisible(relationType, box.checked);
          }
        });
      })(type, checkbox);

      fieldset.appendChild(label);
    }
    return fieldset;
  }

  /** 缩放 +/− 与重置（委托 GraphRenderer，需求 9.1/9.2/9.4）。 */
  function buildZoomControls(doc) {
    var wrap = el(doc, "div", "graph-toolbar__zoom");

    var zoomIn = el(doc, "button", "graph-toolbar__zoom-btn", "＋");
    zoomIn.type = "button";
    zoomIn.setAttribute("aria-label", "放大");
    zoomIn.addEventListener("click", function () {
      var renderer = getGraphRenderer();
      if (renderer && typeof renderer.zoomIn === "function") renderer.zoomIn();
    });

    var zoomOut = el(doc, "button", "graph-toolbar__zoom-btn", "－");
    zoomOut.type = "button";
    zoomOut.setAttribute("aria-label", "缩小");
    zoomOut.addEventListener("click", function () {
      var renderer = getGraphRenderer();
      if (renderer && typeof renderer.zoomOut === "function") renderer.zoomOut();
    });

    var reset = el(doc, "button", "graph-toolbar__zoom-btn graph-toolbar__reset-btn", "重置视图");
    reset.type = "button";
    reset.addEventListener("click", function () {
      var renderer = getGraphRenderer();
      if (renderer && typeof renderer.resetView === "function") renderer.resetView();
    });

    wrap.appendChild(zoomIn);
    wrap.appendChild(zoomOut);
    wrap.appendChild(reset);
    return wrap;
  }

  /** 图例：说明五类关系边的视觉样式含义（需求 5.6）。 */
  function buildLegend(doc) {
    var wrap = el(doc, "div", "graph-toolbar__legend");
    wrap.appendChild(el(doc, "span", "graph-toolbar__legend-title", "图例"));

    var list = el(doc, "ul", "graph-toolbar__legend-list");
    var types = getEdgeTypes();
    for (var i = 0; i < types.length; i++) {
      var type = types[i];
      var meta = RELATION_META[type] || { label: type, lineDesc: "" };

      var item = el(doc, "li", "graph-toolbar__legend-item");
      item.setAttribute("data-relation-type", type);

      var swatch = el(doc, "span", "graph-toolbar__legend-swatch");
      swatch.style.backgroundColor = colorOfType(type);
      item.appendChild(swatch);

      var desc = meta.lineDesc ? meta.label + "（" + meta.lineDesc + "）" : meta.label;
      item.appendChild(el(doc, "span", "graph-toolbar__legend-text", desc));
      list.appendChild(item);
    }
    wrap.appendChild(list);
    return wrap;
  }

  /**
   * 渲染工具栏到 #graph-toolbar：搜索框 / 项目展开收起 / 五类关系开关 / 缩放 +− / 重置 / 图例。
   * 工具栏容器不存在时安全跳过（图谱仍可交互）。
   * @param {Document} doc
   */
  function renderToolbar(doc) {
    var toolbar = resolveToolbar(doc);
    if (!isElement(toolbar)) return;
    clearContainer(toolbar);

    var inner = el(doc, "div", "graph-toolbar__inner");
    inner.appendChild(buildSearchBox(doc));
    inner.appendChild(buildClusterControls(doc));
    inner.appendChild(buildRelationToggles(doc));
    inner.appendChild(buildZoomControls(doc));
    inner.appendChild(buildLegend(doc));
    toolbar.appendChild(inner);
  }

  // ---------------------------------------------------------------------------
  // 降级列表
  // ---------------------------------------------------------------------------

  /**
   * 图库不可用（或 init 在当前环境返回 null）→ 列表降级：以「项目团 → 功能节点入口」呈现，
   * 点击入口仍可打开词条并同步路由（需求 13.1、13.2）。
   * @param {Element} target 渲染降级列表的容器（图谱画布）
   * @param {string} [message] 自定义说明文案
   */
  function renderFallback(target, message) {
    var errorView = getErrorView();
    if (!errorView || typeof errorView.renderGraphFallback !== "function" || !isElement(target)) {
      return;
    }
    var projects = buildFallbackProjects();
    errorView.renderGraphFallback(target, projects, {
      message: message,
      onSelectNode: function (nodeId) {
        openWiki(nodeId);
        navigate({ view: "node", params: { nodeId: nodeId } });
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 对外接口
  // ---------------------------------------------------------------------------

  /**
   * 渲染全局图谱视图。
   *   - 图库可用且画布 init 成功 → 渲染图谱 + 工具栏 + 绑定事件；params.focus 存在时聚焦该节点。
   *   - 图库不可用，或 cytoscape 完整 init 在当前环境（如 jsdom）返回 null → 渲染降级列表。
   * @param {Element} container 视图容器（可为 #graph-canvas 本身，或其祖先）
   * @param {{ focus?: string }} [params] 路由参数（focus 用于深链接聚焦）
   * @returns {boolean} 是否走了「图谱」分支（true=图谱，false=降级）
   */
  function render(container, params) {
    var doc = getDocument();
    if (!doc) return false;

    var canvas = resolveCanvas(container, doc);
    var renderer = getGraphRenderer();
    var available =
      renderer && typeof renderer.isAvailable === "function" && renderer.isAvailable() === true;

    if (available && isElement(canvas) && typeof renderer.init === "function") {
      var nodes = readNodes();
      var edges = readEdges();

      // 重建前先销毁上一轮实例，避免重复 init 在同一容器上叠加（destroy 对 null 安全）。
      if (typeof renderer.destroy === "function") {
        renderer.destroy();
      }

      var cy = renderer.init(canvas, { nodes: nodes, edges: edges });
      if (cy) {
        if (typeof renderer.applyStyle === "function") renderer.applyStyle();
        if (typeof renderer.runLayout === "function") renderer.runLayout();

        renderToolbar(doc);
        bindGraphEvents(renderer);

        // 深链接聚焦（#/graph?focus=<id>，需求 2.1、10.2）。
        if (params && typeof params.focus === "string" && params.focus.length > 0) {
          focus(params.focus);
        }
        return true;
      }
      // init 返回 null（如 jsdom 下完整初始化不可用）→ 落入降级分支。
    }

    // 图库不可用 / 画布缺失 / init 返回 null → 列表降级（需求 13.1、13.2）。
    renderFallback(canvas);
    return false;
  }

  /**
   * 聚焦到目标节点：供深链接（#/graph?focus、#/node/<id>）与词条关联点击调用（需求 7.3、10.2）。
   *   - 图库可用：GraphRenderer.focusNode(nodeId)（内部展开所属团 + 居中 + 高亮）+ 打开词条。
   *   - 图库不可用：直接打开词条。
   *   - nodeId 在 Registry 不存在：Toast 提示且不改变视图（容错）。
   * @param {string} nodeId
   */
  function focus(nodeId) {
    var registry = getRegistry();
    var node =
      registry && typeof registry.getNode === "function" && typeof nodeId === "string"
        ? registry.getNode(nodeId)
        : null;

    if (!node) {
      var errorView = getErrorView();
      if (errorView && typeof errorView.showToast === "function") {
        errorView.showToast("节点不存在 / 无法定位", { type: "info" });
      }
      return;
    }

    var renderer = getGraphRenderer();
    var available =
      renderer && typeof renderer.isAvailable === "function" && renderer.isAvailable() === true;
    if (available && typeof renderer.focusNode === "function") {
      renderer.focusNode(nodeId);
    }
    openWiki(nodeId);
  }

  var graphView = {
    render: render,
    focus: focus,
  };

  // 运行时：挂载到全局 GigViz 命名空间（经典脚本，file:// 兼容）。
  GigViz.graphView = graphView;

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本下 module 未定义将跳过。
  if (typeof module !== "undefined" && module.exports) {
    module.exports = graphView;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
