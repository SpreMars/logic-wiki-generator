/*
 * wikiView.js —— Wiki 模式视图（src/views/wikiView.js）
 *
 * 职责：
 *   提供与「图谱模式」并列的「Wiki 模式」。左侧为可逐级展开的三级目录树：
 *     项目（gsalary / gigadmin / gigfront / gigh5）
 *       → 该项目的功能 / 页面节点（kind=feature/page）
 *         → 该节点内部思维导图（mindMap）的子节点（逐级，仅展示，不可跳详情）
 *   点击目录中的「功能 / 页面节点」→ 右侧详情区展示该节点完整 wiki 词条
 *   （复用 nodeWikiView.render），并将路由同步到 `#/wiki/node/<id>`。
 *
 *   两模式共用同一份 Registry 数据；wikiView 仅负责「目录树 + 详情容器」的装配，
 *   词条内容渲染完全复用 nodeWikiView。
 *
 * 容器（index.html 在 #wiki-mode 内提供，Wiki 模式时显示）：
 *   - #wiki-tree    左侧目录树
 *   - #wiki-detail  右侧详情区（nodeWikiView 渲染目标）
 *
 * 运行时形态：兼容 file:// 的经典脚本，挂载到 GigViz.wikiView。所有文案以 textContent
 *   写入，不使用 innerHTML。
 */
(function (global) {
  "use strict";

  var GigViz = (global.GigViz = global.GigViz || {});

  /** 项目展示名（与图谱配色一致的中文标签）。 */
  var PROJECT_LABELS = {
    gsalary: "gsalary（后端）",
    gigadmin: "gigadmin（后台）",
    gigfront: "gigfront（App）",
    gigh5: "gigh5（H5）",
  };
  /** 项目圆点配色（与 GraphRenderer.PROJECT_STYLE_SPEC 对齐）。 */
  var PROJECT_COLORS = {
    gsalary: "#f59e0b",
    gigadmin: "#3b82f6",
    gigfront: "#22c55e",
    gigh5: "#8b5cf6",
  };

  function getDocument() {
    if (typeof document !== "undefined" && document) return document;
    return (global && global.document) || null;
  }
  function isElement(node) {
    return !!node && typeof node === "object" && node.nodeType === 1;
  }
  function getRegistry() {
    return (GigViz && GigViz.Registry) || null;
  }
  function getNodeWikiView() {
    return (GigViz && GigViz.nodeWikiView) || null;
  }
  function getRouter() {
    return (GigViz && GigViz.Router) || null;
  }

  function el(doc, tag, className, text) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function clearContainer(container) {
    while (container && container.firstChild) {
      container.removeChild(container.firstChild);
    }
  }

  /** 当前选中的节点 id（用于目录高亮）。 */
  var selectedNodeId = null;
  /** 已渲染的目录树根容器引用（用于刷新选中高亮）。 */
  var treeRootEl = null;
  /** 已构建目录树的「数据签名」（节点 id 序列）。签名不变则复用现有树 DOM，避免每次点击重建。 */
  var treeBuiltSignature = null;

  // ---------------------------------------------------------------------------
  // 目录树构造
  // ---------------------------------------------------------------------------

  /** 按 project 分组已注册节点，返回 { projectId: GraphNode[] }（保持注册顺序）。 */
  function groupNodesByProject(registry) {
    var byProject = Object.create(null);
    var order = [];
    var nodes = typeof registry.getNodes === "function" ? registry.getNodes() : [];
    if (!Array.isArray(nodes)) nodes = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!n || typeof n.project !== "string") continue;
      if (!byProject[n.project]) {
        byProject[n.project] = [];
        order.push(n.project);
      }
      byProject[n.project].push(n);
    }
    return { byProject: byProject, order: order };
  }

  /**
   * 计算目录树的数据签名（已注册节点 id 的有序拼接）。
   * 节点集合不变 → 签名不变 → renderTree 复用现有树 DOM（不重建）。
   * @param {object} registry
   * @returns {string}
   */
  function computeTreeSignature(registry) {
    var nodes = typeof registry.getNodes === "function" ? registry.getNodes() : [];
    if (!Array.isArray(nodes)) return "";
    var ids = [];
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i] && typeof nodes[i].id === "string") ids.push(nodes[i].id);
    }
    return ids.join("|");
  }

  /**
   * 渲染思维导图子节点为目录第三级（递归、仅展示，不绑定详情跳转）。
   * @param {Document} doc
   * @param {object} mmNode MindMapNode（{id,label,children}）
   * @returns {Element} <li>
   */
  function renderMindMapItem(doc, mmNode) {
    var li = el(doc, "li", "wiki-tree__mm-item");
    var hasChildren = Array.isArray(mmNode.children) && mmNode.children.length > 0;

    var row = el(doc, "div", "wiki-tree__row wiki-tree__row--mm");
    if (hasChildren) {
      var twist = el(doc, "button", "wiki-tree__twist", "▸");
      twist.type = "button";
      twist.setAttribute("aria-expanded", "false");
      row.appendChild(twist);
      var label = el(doc, "span", "wiki-tree__label wiki-tree__label--mm", mmNode.label || mmNode.id || "");
      row.appendChild(label);
      li.appendChild(row);

      var subUl = el(doc, "ul", "wiki-tree__children");
      subUl.hidden = true;
      for (var i = 0; i < mmNode.children.length; i++) {
        subUl.appendChild(renderMindMapItem(doc, mmNode.children[i]));
      }
      li.appendChild(subUl);

      var toggle = function () {
        var open = subUl.hidden;
        subUl.hidden = !open;
        twist.textContent = open ? "▾" : "▸";
        twist.setAttribute("aria-expanded", open ? "true" : "false");
      };
      twist.addEventListener("click", toggle);
      label.addEventListener("click", toggle);
    } else {
      row.appendChild(el(doc, "span", "wiki-tree__twist wiki-tree__twist--leaf", "·"));
      row.appendChild(el(doc, "span", "wiki-tree__label wiki-tree__label--mm", mmNode.label || mmNode.id || ""));
      li.appendChild(row);
    }
    return li;
  }

  /**
   * 渲染功能/页面节点为目录第二级；点击其标签 → 打开详情（导航到 #/wiki/node/<id>）。
   * 若该节点含 mindMap，则其内部子节点作为第三级（可展开）。
   * @param {Document} doc
   * @param {object} node GraphNode
   * @param {(nodeId:string)=>void} onSelect
   * @returns {Element} <li>
   */
  function renderNodeItem(doc, node, onSelect) {
    var li = el(doc, "li", "wiki-tree__node-item");
    li.setAttribute("data-node-id", node.id);

    var row = el(doc, "div", "wiki-tree__row wiki-tree__row--node");

    var mm = node.mindMap;
    var mmChildren = mm && Array.isArray(mm.children) ? mm.children : [];
    var hasMm = mmChildren.length > 0;

    if (hasMm) {
      var twist = el(doc, "button", "wiki-tree__twist", "▸");
      twist.type = "button";
      twist.setAttribute("aria-expanded", "false");
      row.appendChild(twist);
    } else {
      row.appendChild(el(doc, "span", "wiki-tree__twist wiki-tree__twist--leaf", "·"));
    }

    // 节点名：可点击打开详情
    var nameBtn = el(doc, "button", "wiki-tree__label wiki-tree__label--node", node.name || node.id);
    nameBtn.type = "button";
    nameBtn.setAttribute("data-node-id", node.id);
    nameBtn.addEventListener("click", function () {
      if (typeof onSelect === "function") onSelect(node.id);
    });
    row.appendChild(nameBtn);
    li.appendChild(row);

    if (hasMm) {
      var subUl = el(doc, "ul", "wiki-tree__children");
      subUl.hidden = true;
      for (var i = 0; i < mmChildren.length; i++) {
        subUl.appendChild(renderMindMapItem(doc, mmChildren[i]));
      }
      li.appendChild(subUl);

      var twistBtn = row.querySelector(".wiki-tree__twist");
      twistBtn.addEventListener("click", function () {
        var open = subUl.hidden;
        subUl.hidden = !open;
        twistBtn.textContent = open ? "▾" : "▸";
        twistBtn.setAttribute("aria-expanded", open ? "true" : "false");
      });
    }
    return li;
  }

  /**
   * 渲染项目为目录第一级（默认展开）；其下为该项目的功能/页面节点。
   * @param {Document} doc
   * @param {string} projectId
   * @param {object[]} nodes
   * @param {(nodeId:string)=>void} onSelect
   * @returns {Element} <li>
   */
  function renderProjectItem(doc, projectId, nodes, onSelect) {
    var li = el(doc, "li", "wiki-tree__project-item");

    var row = el(doc, "div", "wiki-tree__row wiki-tree__row--project");
    var twist = el(doc, "button", "wiki-tree__twist", "▾");
    twist.type = "button";
    twist.setAttribute("aria-expanded", "true");
    row.appendChild(twist);

    var dot = el(doc, "span", "wiki-tree__project-dot");
    dot.style.backgroundColor = PROJECT_COLORS[projectId] || "#64748b";
    row.appendChild(dot);

    row.appendChild(
      el(doc, "span", "wiki-tree__label wiki-tree__label--project", PROJECT_LABELS[projectId] || projectId)
    );
    row.appendChild(el(doc, "span", "wiki-tree__count", "(" + nodes.length + ")"));
    li.appendChild(row);

    var ul = el(doc, "ul", "wiki-tree__children");
    for (var i = 0; i < nodes.length; i++) {
      ul.appendChild(renderNodeItem(doc, nodes[i], onSelect));
    }
    li.appendChild(ul);

    var toggle = function () {
      var open = ul.hidden;
      ul.hidden = !open;
      twist.textContent = open ? "▾" : "▸";
      twist.setAttribute("aria-expanded", open ? "true" : "false");
    };
    twist.addEventListener("click", toggle);

    return li;
  }

  /** 刷新目录树中「当前选中节点」的高亮。 */
  function refreshSelectionHighlight() {
    if (!treeRootEl) return;
    var prev = treeRootEl.querySelectorAll(".wiki-tree__label--node.is-selected");
    for (var i = 0; i < prev.length; i++) {
      prev[i].classList.remove("is-selected");
    }
    if (selectedNodeId) {
      var cur = treeRootEl.querySelector(
        '.wiki-tree__label--node[data-node-id="' + cssEscape(selectedNodeId) + '"]'
      );
      if (cur) cur.classList.add("is-selected");
    }
  }

  /** 最小 CSS 属性选择器值转义（节点 id 含冒号，querySelector 需转义）。 */
  function cssEscape(value) {
    return String(value).replace(/["\\]/g, "\\$&");
  }

  // ---------------------------------------------------------------------------
  // 容器解析
  // ---------------------------------------------------------------------------

  function getTreeEl(doc) {
    return doc && typeof doc.getElementById === "function" ? doc.getElementById("wiki-tree") : null;
  }
  function getDetailEl(doc) {
    return doc && typeof doc.getElementById === "function" ? doc.getElementById("wiki-detail") : null;
  }

  // ---------------------------------------------------------------------------
  // 对外接口
  // ---------------------------------------------------------------------------

  /**
   * 渲染 Wiki 模式目录树。
   *
   * 幂等：目录树只在「首次构建」或「数据签名变化」时重建 DOM；否则复用现有树，
   * 仅刷新选中高亮。这样用户点击节点（经路由再次进入渲染）不会重建整棵树，
   * 从而保留展开/收起状态与滚动位置（修复「树点击后乱跳」）。
   *
   * @param {Element} [container] 目录树容器（默认 #wiki-tree）
   * @param {boolean} [forceRebuild] 强制重建（如数据热更新后）
   */
  function renderTree(container, forceRebuild) {
    var doc = getDocument();
    if (!doc) return;
    var tree = isElement(container) ? container : getTreeEl(doc);
    if (!isElement(tree)) return;
    var registry = getRegistry();

    if (!registry) {
      clearContainer(tree);
      treeRootEl = tree;
      treeBuiltSignature = null;
      tree.appendChild(el(doc, "p", "wiki-tree__empty", "数据不可用"));
      return;
    }

    var grouped = groupNodesByProject(registry);
    if (grouped.order.length === 0) {
      clearContainer(tree);
      treeRootEl = tree;
      treeBuiltSignature = null;
      tree.appendChild(el(doc, "p", "wiki-tree__empty", "暂无可展示的模块"));
      return;
    }

    // 计算数据签名（节点 id 序列）；若与已构建的一致且树仍在该容器内，则复用、不重建。
    var signature = computeTreeSignature(registry);
    var alreadyBuilt =
      !forceRebuild &&
      treeBuiltSignature === signature &&
      treeRootEl === tree &&
      tree.querySelector(".wiki-tree__root");
    if (alreadyBuilt) {
      // 复用现有树：仅刷新选中高亮，保留展开态与滚动位置。
      refreshSelectionHighlight();
      return;
    }

    clearContainer(tree);
    treeRootEl = tree;
    treeBuiltSignature = signature;

    var onSelect = function (nodeId) {
      openDetail(nodeId, /*navigate*/ true);
    };

    var rootUl = el(doc, "ul", "wiki-tree__root");
    for (var i = 0; i < grouped.order.length; i++) {
      var pid = grouped.order[i];
      rootUl.appendChild(renderProjectItem(doc, pid, grouped.byProject[pid], onSelect));
    }
    tree.appendChild(rootUl);
    refreshSelectionHighlight();
  }

  /**
   * 在右侧详情区展示某节点完整词条（复用 nodeWikiView）。
   * @param {string} nodeId
   * @param {boolean} [navigate] 是否同步路由到 #/wiki/node/<id>
   */
  function openDetail(nodeId, navigate) {
    var doc = getDocument();
    if (!doc || typeof nodeId !== "string" || !nodeId) return;
    var detail = getDetailEl(doc);
    var wikiView = getNodeWikiView();
    if (isElement(detail) && wikiView && typeof wikiView.render === "function") {
      // Wiki 模式详情内的关联跳转应停留在 Wiki 模式（不与图谱交互）：先置关联导航模式为 'wiki'。
      if (typeof wikiView.setRelationNavMode === "function") {
        wikiView.setRelationNavMode("wiki");
      }
      // nodeWikiView 渲染时会移除容器 hidden；详情区无需 hidden 语义，直接渲染。
      detail.hidden = false;
      wikiView.render(detail, { nodeId: nodeId });
    }
    selectedNodeId = nodeId;
    refreshSelectionHighlight();

    if (navigate) {
      var router = getRouter();
      if (router && typeof router.navigate === "function") {
        router.navigate({ view: "wikiNode", params: { nodeId: nodeId } });
      }
    }
  }

  /**
   * 渲染 Wiki 模式（目录树 + 可选打开某节点详情）。
   * @param {{ nodeId?: string }} [params]
   */
  function render(params) {
    renderTree();
    var doc = getDocument();
    var detail = getDetailEl(doc);
    var nodeId = params && params.nodeId;
    if (typeof nodeId === "string" && nodeId) {
      openDetail(nodeId, /*navigate*/ false);
    } else if (isElement(detail)) {
      // 无选中节点：详情区显示引导提示
      clearContainer(detail);
      detail.appendChild(
        el(doc, "p", "wiki-detail__hint", "从左侧目录选择一个功能 / 页面查看详情")
      );
      selectedNodeId = null;
      refreshSelectionHighlight();
    }
  }

  var wikiView = {
    render: render,
    renderTree: renderTree,
    openDetail: openDetail,
  };
  GigViz.wikiView = wikiView;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = wikiView;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
