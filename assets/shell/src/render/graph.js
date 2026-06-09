/*
 * Graph_Renderer —— 全局知识图谱渲染器（src/render/graph.js）
 * 设计依据：design.md「Components and Interfaces: Graph_Renderer」、Correctness Property 13。
 *
 * 视觉风格（Obsidian 扁平知识图谱）：
 *   - 扁平铺开：全部功能/页面节点为「小圆点 + 标签」，由力导向布局（cose）自然散开，
 *     不使用 compound 项目团方块。项目区分改用「圆点颜色」（四项目各一色）。
 *   - 边一律细灰线：默认所有关系边为细灰线，不以粗彩色区分五类；鼠标悬停/选中某节点时，
 *     高亮该节点及其相邻边、淡化其余（Obsidian 式聚焦），不产生「光束汇聚」。
 *   - 关系类型筛选：默认全开；可按 type 显隐边（setRelationVisible）。
 *
 * 关注点分离（jsdom 可测性，见 design.md「Testing Strategy」）：
 *   把「无 DOM / 无 cytoscape 可计算」的逻辑抽成纯函数，与依赖 cy 实例的渲染分离：
 *     - computeVisibleEdges(edges, enabledTypes)  关系类型可见性筛选（Property 13）
 *   纯函数即使在 cytoscape 不可用时也能工作；cy 相关方法对所有 cy 调用做防御性保护，
 *   容器为空或图库不可用时安全返回（不抛）。
 *
 * 运行时 / 测试双形态（沿用 registry.js / router.js 的「双模式暴露」范式）：
 *   - 运行时（浏览器，含 file://）：经典脚本，挂载到全局 `GigViz.GraphRenderer`。
 *   - 测试（Vitest + jsdom / 纯 node）：副作用导入后通过 `globalThis.GigViz.GraphRenderer`
 *     或 CommonJS `module.exports` 访问纯函数。
 *
 * 兼容性说明：为不破坏既有 graphView/app 的调用，保留 expandCluster / collapseCluster /
 *   isExpanded / computeRenderedEdges / clusterIdOf 等接口，但在扁平风格下它们为无副作用的
 *   兼容桩（不再有「团展开/收起」语义）。
 */
(function (global) {
  "use strict";

  var GigViz = (global.GigViz = global.GigViz || {});

  /** 五类合法关系边类型（与 registry.js / schema.js 保持一致）。 */
  var EDGE_TYPES = ["call", "flow", "fe-be", "data", "module"];

  /**
   * 五类边的关系元信息（保留，供工具栏图例/筛选展示文案与可选「按类型上色」复用）。
   * 扁平风格下默认不按此上色——边统一细灰线；此处颜色仅供筛选开关样块/图例使用。
   */
  var EDGE_STYLE_SPEC = {
    call: { color: "#f97316", lineStyle: "solid", directed: true },
    flow: { color: "#8b5cf6", lineStyle: "dashed", directed: true },
    "fe-be": { color: "#06b6d4", lineStyle: "solid", directed: true },
    data: { color: "#22c55e", lineStyle: "solid", directed: false },
    module: { color: "#94a3b8", lineStyle: "dotted", directed: false },
  };

  /** 四个项目的圆点配色（Obsidian 风格：节点用颜色区分项目）。 */
  var PROJECT_STYLE_SPEC = {
    gsalary: { color: "#f59e0b" }, // 琥珀
    gigadmin: { color: "#3b82f6" }, // 蓝
    gigfront: { color: "#22c55e" }, // 绿
    gigh5: { color: "#8b5cf6" }, // 紫
  };
  var FALLBACK_PROJECT_COLOR = "#64748b";

  // —— 边视觉常量（细灰线 + 聚焦高亮）——
  var EDGE_BASE_COLOR = "#d2d7e0";
  var EDGE_HILITE_COLOR = "#475569";
  var NODE_LABEL_COLOR = "#475569";
  var NODE_BORDER_COLOR = "#ffffff";

  // ===========================================================================
  // 纯函数区（无 DOM / 无 cytoscape 依赖，可在纯 node 环境调用与测试）
  // ===========================================================================

  /** 兼容桩：项目 → 团 id（扁平风格已不用 compound，仅保留以免外部引用报错）。 */
  function clusterIdOf(projectId) {
    return "cluster:" + String(projectId);
  }

  /** 兼容桩：是否团 id。 */
  function isClusterId(id) {
    return typeof id === "string" && id.indexOf("cluster:") === 0;
  }

  /** 将「数组 / Set」归一化为 Set。 */
  function toSet(input) {
    if (input instanceof Set) return input;
    if (Array.isArray(input)) return new Set(input);
    return new Set();
  }

  /**
   * 关系类型可见性筛选纯函数（Property 13 验证目标）。
   * 返回 `edges` 中 type ∈ `enabledTypes` 的边——不增不删、保持原引用与顺序；
   * enabledTypes 为空 → 空数组；幂等可逆。不依赖 DOM / cytoscape。
   * @param {Array<{type:string}>} edges
   * @param {Array<string>|Set<string>} enabledTypes
   * @returns {Array<{type:string}>}
   */
  function computeVisibleEdges(edges, enabledTypes) {
    if (!Array.isArray(edges)) return [];
    var enabled = toSet(enabledTypes);
    var result = [];
    for (var i = 0; i < edges.length; i++) {
      var edge = edges[i];
      if (edge && enabled.has(edge.type)) {
        result.push(edge);
      }
    }
    return result;
  }

  /**
   * 兼容桩：扁平风格下「应渲染边集合」恒等于「类型开启的边」，无团聚合。
   * 保留签名供既有调用，不做团到团聚合。
   * @param {Array} edges
   * @param {Object} _nodeProjectMap
   * @param {Array|Set} _expandedProjects
   * @returns {Array}
   */
  function computeRenderedEdges(edges, _nodeProjectMap, _expandedProjects) {
    return Array.isArray(edges) ? edges.slice() : [];
  }

  // ===========================================================================
  // cy 相关区（依赖 cytoscape 与 DOM；对所有 cy 调用做防御性保护）
  // ===========================================================================

  var cy = null;
  var nodesData = [];
  var edgesData = [];
  var nodeProjectMap = Object.create(null);
  var disabledTypes = new Set();
  var hasFocus = false;

  function getCytoscape() {
    if (typeof cytoscape !== "undefined" && typeof cytoscape === "function") {
      return cytoscape;
    }
    if (global && typeof global.cytoscape === "function") {
      return global.cytoscape;
    }
    return null;
  }

  /** 检测图库是否可用（供 graphView 降级判断，需求 13）。 */
  function isAvailable() {
    return getCytoscape() !== null;
  }

  function projectColor(project) {
    var spec = PROJECT_STYLE_SPEC[project];
    return spec ? spec.color : FALLBACK_PROJECT_COLOR;
  }

  /**
   * 由 nodes/edges 构造扁平 Cytoscape elements：
   *   - 每个功能/页面节点为独立圆点（无 parent），data.color 按项目着色。
   *   - 每条边携带 type/direction；class=type 便于按类型显隐。
   * @returns {{nodes: object[], edges: object[]}}
   */
  function buildElements(nodes, edges) {
    var elementNodes = [];
    var elementEdges = [];

    for (var j = 0; j < nodes.length; j++) {
      var n = nodes[j];
      if (!n || typeof n.id !== "string") continue;
      elementNodes.push({
        data: {
          id: n.id,
          label: n.name || n.id,
          project: n.project,
          kind: n.kind,
          status: n.status,
          summary: n.summary,
          color: projectColor(n.project),
        },
        classes: n.kind || "feature",
      });
    }

    for (var k = 0; k < edges.length; k++) {
      var e = edges[k];
      if (!e || typeof e.source !== "string" || typeof e.target !== "string") continue;
      var direction = e.direction === "undirected" ? "undirected" : e.direction || "directed";
      elementEdges.push({
        data: {
          id: "edge|" + k + "|" + e.source + "|" + e.target + "|" + e.type,
          source: e.source,
          target: e.target,
          type: e.type,
          direction: direction,
          label: e.label || "",
        },
        classes: e.type,
      });
    }

    return { nodes: elementNodes, edges: elementEdges };
  }

  /**
   * 用给定节点/边建图（扁平力导向；细灰线）。容器为空或 cytoscape 不可用时安全返回 null。
   */
  function init(container, data) {
    var factory = getCytoscape();
    if (!factory || !container) return null;

    nodesData = data && Array.isArray(data.nodes) ? data.nodes : [];
    edgesData = data && Array.isArray(data.edges) ? data.edges : [];

    nodeProjectMap = Object.create(null);
    for (var i = 0; i < nodesData.length; i++) {
      var node = nodesData[i];
      if (node && typeof node.id === "string" && typeof node.project === "string") {
        nodeProjectMap[node.id] = node.project;
      }
    }

    disabledTypes = new Set();
    hasFocus = false;

    var elements = buildElements(nodesData, edgesData);
    disabledProjects = new Set();
    // 清除容器内静态占位（index.html 的「正在初始化…」.placeholder），否则会遮挡图谱。
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }

    try {
      cy = factory({
        container: container,
        elements: elements,
        style: buildStylesheet(),
        wheelSensitivity: 0.2,
        minZoom: 0.1,
        maxZoom: 4,
      });
    } catch (err) {
      cy = null;
      return null;
    }

    applyRelationVisibility();
    return cy;
  }

  /**
   * 生成 Cytoscape 样式表（Obsidian 扁平风格）：
   *   - 节点：小圆点（按项目着色）+ 节点下方标签；
   *   - 边：细灰线、无箭头（默认）；
   *   - 高亮态 .highlighted / 淡化态 .faded / 隐藏 .hidden。
   */
  function buildStylesheet() {
    var styles = [];

    // 圆点节点：颜色取 data(color)，标签在圆点下方
    styles.push({
      selector: "node",
      style: {
        "background-color": "data(color)",
        "border-color": NODE_BORDER_COLOR,
        "border-width": 1.5,
        width: 14,
        height: 14,
        shape: "ellipse",
        label: "data(label)",
        "font-size": 9,
        color: NODE_LABEL_COLOR,
        "text-valign": "bottom",
        "text-halign": "center",
        "text-margin-y": 3,
        "text-wrap": "wrap",
        "text-max-width": 90,
        "min-zoomed-font-size": 6,
      },
    });

    // 边：细灰线、贝塞尔曲线、默认无箭头、无标签（保持画面干净）
    styles.push({
      selector: "edge",
      style: {
        width: 1,
        "curve-style": "bezier",
        "line-color": EDGE_BASE_COLOR,
        "target-arrow-shape": "none",
        opacity: 0.7,
        label: "",
      },
    });

    // 高亮态：节点放大描边、边加深变粗
    styles.push({
      selector: "node.highlighted",
      style: {
        "border-color": EDGE_HILITE_COLOR,
        "border-width": 2.5,
        width: 18,
        height: 18,
        "font-size": 11,
        "font-weight": "bold",
        "z-index": 999,
        opacity: 1,
      },
    });
    styles.push({
      selector: "edge.highlighted",
      style: {
        "line-color": EDGE_HILITE_COLOR,
        width: 2,
        opacity: 1,
        "z-index": 999,
      },
    });
    styles.push({
      selector: ".faded",
      style: { opacity: 0.08 },
    });
    styles.push({
      selector: ".hidden",
      style: { display: "none" },
    });

    return styles;
  }

  /** 重新应用样式表。cy 不可用时安全返回。 */
  function applyStyle() {
    if (!cy) return;
    try {
      cy.style(buildStylesheet());
    } catch (err) {
      /* 样式应用失败不影响其余交互 */
    }
  }

  /** 运行扁平力导向布局（内置 cose），适配整图自然散开。cy 不可用时安全返回。 */
  function runLayout() {
    if (!cy) return;
    try {
      var layout = cy.layout({
        name: "cose",
        animate: false,
        idealEdgeLength: 90,
        nodeOverlap: 12,
        nodeRepulsion: 12000,
        gravity: 0.3,
        componentSpacing: 120,
        padding: 30,
        randomize: true,
        fit: true,
      });
      layout.run();
      cy.fit(undefined, 40);
    } catch (err) {
      /* 布局失败不影响数据与其余交互 */
    }
  }

  /** 按关系类型显隐边（维护 disabledTypes 后重算可见性），不增删边数据。 */
  function applyRelationVisibility() {
    if (!cy) return;
    try {
      cy.edges().forEach(function (edge) {
        if (disabledTypes.has(edge.data("type"))) {
          edge.addClass("hidden");
        } else {
          edge.removeClass("hidden");
        }
      });
    } catch (err) {
      /* 忽略 */
    }
  }

  // —— 兼容桩：扁平风格无团展开/收起，但保留接口避免外部调用报错 ——
  function expandCluster() {}
  function collapseCluster() {}
  function isExpanded() {
    return false;
  }

  /** 聚焦节点：居中该节点并高亮其与邻居（Obsidian 式）。cy 不可用/节点不存在时安全返回。 */
  function focusNode(nodeId) {
    if (!cy || typeof nodeId !== "string" || !nodeId) return;
    try {
      var node = cy.getElementById(nodeId);
      if (!node || node.empty()) return;
      cy.animate({ center: { eles: node } }, { duration: 250 });
      highlightNeighbors(nodeId);
    } catch (err) {
      /* 聚焦失败保持图谱可交互（需求 4.4） */
    }
  }

  /** 高亮某节点 + 直接邻居 + 连接边，淡化其余。 */
  function highlightNeighbors(nodeId) {
    if (!cy || typeof nodeId !== "string" || !nodeId) return;
    try {
      var node = cy.getElementById(nodeId);
      if (!node || node.empty()) return;
      var connectedEdges = node.connectedEdges(":visible");
      var neighborhood = node
        .union(connectedEdges)
        .union(connectedEdges.connectedNodes());

      cy.elements().addClass("faded").removeClass("highlighted");
      neighborhood.removeClass("faded").addClass("highlighted");
      hasFocus = true;
    } catch (err) {
      /* 高亮失败保持图谱可交互（需求 4.4） */
    }
  }

  /** 清除高亮/淡化，恢复常态。 */
  function clearHighlight() {
    if (!cy) return;
    try {
      cy.elements().removeClass("faded").removeClass("highlighted");
      hasFocus = false;
    } catch (err) {
      /* 忽略 */
    }
  }

  /** 按 type 显隐边（需求 5.3/5.4/5.5）。 */
  function setRelationVisible(type, visible) {
    if (typeof type !== "string") return;
    if (visible) {
      disabledTypes.delete(type);
    } else {
      disabledTypes.add(type);
    }
    applyRelationVisibility();
  }

  var disabledProjects = new Set();

  /** 按项目显隐节点（及其连边）：Obsidian「颜色组/筛选」式。 */
  function setProjectVisible(project, visible) {
    if (typeof project !== "string") return;
    if (visible) {
      disabledProjects.delete(project);
    } else {
      disabledProjects.add(project);
    }
    if (!cy) return;
    try {
      cy.nodes().forEach(function (node) {
        if (disabledProjects.has(node.data("project"))) {
          node.addClass("hidden");
        } else {
          node.removeClass("hidden");
        }
      });
    } catch (err) {
      /* 忽略 */
    }
  }

  function viewCenter() {
    try {
      return { x: cy.width() / 2, y: cy.height() / 2 };
    } catch (err) {
      return { x: 0, y: 0 };
    }
  }

  function zoomIn() {
    if (!cy) return;
    try {
      cy.zoom({ level: cy.zoom() * 1.2, renderedPosition: viewCenter() });
    } catch (err) {
      /* 忽略 */
    }
  }

  function zoomOut() {
    if (!cy) return;
    try {
      cy.zoom({ level: cy.zoom() * 0.8, renderedPosition: viewCenter() });
    } catch (err) {
      /* 忽略 */
    }
  }

  /** 重置视图：清高亮 + 全览所有可见元素。 */
  function resetView() {
    if (!cy) return;
    try {
      clearHighlight();
      cy.fit(undefined, 40);
    } catch (err) {
      /* 忽略 */
    }
  }

  /**
   * 订阅封装事件：
   *   - 'node:tap'(nodeId)  点击节点
   *   - 'cluster:tap'(项目)  兼容桩，扁平风格不触发（保留以免 graphView 绑定报错）
   *   - 'bg:tap'()          点击空白背景
   * 另内置：鼠标悬停节点高亮、移出恢复（仅当未处于点击聚焦态时），实现 Obsidian 式 hover。
   */
  function on(eventName, handler) {
    if (!cy || typeof handler !== "function") return;
    try {
      if (eventName === "node:tap") {
        cy.on("tap", "node", function (evt) {
          handler(evt.target.id());
        });
        // hover 高亮（不改变点击聚焦态）
        cy.on("mouseover", "node", function (evt) {
          if (!hasFocus) {
            var id = evt.target.id();
            try {
              var node = cy.getElementById(id);
              var ce = node.connectedEdges(":visible");
              var nb = node.union(ce).union(ce.connectedNodes());
              cy.elements().addClass("faded").removeClass("highlighted");
              nb.removeClass("faded").addClass("highlighted");
            } catch (e) {}
          }
        });
        cy.on("mouseout", "node", function () {
          if (!hasFocus) {
            cy.elements().removeClass("faded").removeClass("highlighted");
          }
        });
      } else if (eventName === "cluster:tap") {
        // 扁平风格无团节点：不绑定（兼容桩）
      } else if (eventName === "bg:tap") {
        cy.on("tap", function (evt) {
          if (evt.target === cy) handler();
        });
      }
    } catch (err) {
      /* 事件绑定失败不影响其余交互 */
    }
  }

  /** 销毁 cy 实例并复位状态（测试隔离 / 视图重建）。 */
  function destroy() {
    if (cy) {
      try {
        cy.destroy();
      } catch (err) {
        /* 忽略 */
      }
    }
    cy = null;
    nodesData = [];
    edgesData = [];
    nodeProjectMap = Object.create(null);
    disabledTypes = new Set();
    hasFocus = false;
  }

  var GraphRenderer = {
    isAvailable: isAvailable,
    init: init,
    applyStyle: applyStyle,
    runLayout: runLayout,
    expandCluster: expandCluster,
    collapseCluster: collapseCluster,
    isExpanded: isExpanded,
    focusNode: focusNode,
    highlightNeighbors: highlightNeighbors,
    clearHighlight: clearHighlight,
    setRelationVisible: setRelationVisible,
    setProjectVisible: setProjectVisible,
    zoomIn: zoomIn,
    zoomOut: zoomOut,
    resetView: resetView,
    on: on,
    destroy: destroy,
    // 纯函数（无 DOM / 无 cytoscape 环境可调用与测试）
    computeVisibleEdges: computeVisibleEdges,
    computeRenderedEdges: computeRenderedEdges,
    clusterIdOf: clusterIdOf,
    isClusterId: isClusterId,
    // 常量（供视图层 / 测试引用）
    EDGE_TYPES: EDGE_TYPES,
    EDGE_STYLE_SPEC: EDGE_STYLE_SPEC,
    PROJECT_STYLE_SPEC: PROJECT_STYLE_SPEC,
  };

  global.GigViz = global.GigViz || {};
  global.GigViz.GraphRenderer = GraphRenderer;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = GraphRenderer;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
