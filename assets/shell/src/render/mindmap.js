/*
 * MindMap_Renderer —— SVG 思维导图渲染器（src/render/mindmap.js，任务 5.6）
 *
 * 职责（对应 Requirements 4.2, 4.5, 10.1, 10.2, 10.3, 10.7, 11.5）：
 *   - render(container, root)：基于 layoutTree(root) 的输出，以 SVG 绘制节点与
 *     「每个非根节点指向其父节点」的连线（需求 4.2、4.3 的渲染落地）。
 *   - applyViewport(state)：通过对承载内容的 <g> 应用 SVG transform
 *     （translate + scale）实现缩放 / 平移（需求 10）。
 *   - 接入交互：鼠标滚轮缩放、工具栏按钮（放大 / 缩小 / 重置）、拖拽平移，
 *     以及移动端触摸手势（双指 pinch 缩放、单指拖拽平移，需求 11.5）。
 *   - 渲染抛错时在该容器内显示「该子模块思维导图渲染失败」提示，且因每个 render
 *     调用自包含、互不共享可变状态，单个子模块渲染失败不影响其他子模块视图（需求 4.5）。
 *
 * 运行时形态：兼容 `file://` 的「经典脚本」（参考 registry.js / router.js 的 IIFE 写法）。
 *   - 本文件以 <script src> 形式被 index.html 直接加载，不使用顶层 ESM
 *     `import` / `export`（否则在 file:// 经典脚本加载下会解析失败）。
 *   - 依赖的纯函数在「运行时」从全局命名空间读取：
 *       布局：GigViz.mindmapLayout.layoutTree
 *       视口：GigViz.viewport.{zoomIn,zoomOut,pan,reset,clampScale,initialViewport}
 *     （延迟读取，避免脚本加载顺序问题）。
 *   - 缩放 / 平移的「数学状态变换」一律委托给 viewport.js 的纯函数，
 *     从而与 Property 6（缩放区间）、Property 7（平移叠加 / 重置归一）保持一致。
 *
 * 对外暴露：
 *   - 运行时：GigViz.MindMapRenderer（含 render / applyViewport）。
 *   - 测试：副作用 import 本文件后从 globalThis.GigViz.MindMapRenderer 读取；
 *     同时提供 CommonJS module.exports 互操作。
 *
 * DOM 操作统一使用 SVG 命名空间：document.createElementNS(SVG_NS, ...)。
 */
(function (global) {
  "use strict";

  /** SVG 命名空间。 */
  var SVG_NS = "http://www.w3.org/2000/svg";

  /** 节点矩形尺寸（逻辑像素），矩形以布局坐标 (x,y) 为中心绘制。 */
  var NODE_WIDTH = 160;
  var NODE_HEIGHT = 40;

  // ---------------------------------------------------------------------------
  // 运行时依赖访问器（延迟读取全局命名空间，规避脚本加载顺序问题）
  // ---------------------------------------------------------------------------

  /** 取得 document（浏览器 / jsdom 均存在）。 */
  function getDocument() {
    if (typeof document !== "undefined") return document;
    return global.document || null;
  }

  /** 取得 window（用于拖拽期间的全局 mousemove / mouseup 监听）。 */
  function getWindow() {
    if (typeof window !== "undefined") return window;
    return global.window || null;
  }

  /** 取得布局纯函数集合（GigViz.mindmapLayout）。 */
  function getLayout() {
    return (global.GigViz && global.GigViz.mindmapLayout) || null;
  }

  /** 取得视口纯函数集合（GigViz.viewport）。 */
  function getViewport() {
    return (global.GigViz && global.GigViz.viewport) || null;
  }

  // ---------------------------------------------------------------------------
  // DOM / SVG 辅助
  // ---------------------------------------------------------------------------

  /**
   * 创建带属性的 SVG 元素。
   * @param {string} name 标签名（如 'svg' / 'g' / 'rect' / 'line' / 'text'）
   * @param {Object} [attrs] 属性键值对
   * @returns {SVGElement}
   */
  function svgEl(name, attrs) {
    var doc = getDocument();
    var node = doc.createElementNS(SVG_NS, name);
    if (attrs) {
      for (var key in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, key)) {
          node.setAttribute(key, String(attrs[key]));
        }
      }
    }
    return node;
  }

  /** 移除元素的全部子节点。 */
  function clearElement(el) {
    while (el && el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  /**
   * 遍历思维导图树，收集 节点 id → 标签 的映射（layoutTree 仅返回坐标，不含标签）。
   * @param {Object|null|undefined} root
   * @returns {Object<string,string>}
   */
  function collectLabels(root) {
    var labels = Object.create(null);
    if (!root || typeof root !== "object") return labels;
    var stack = [root];
    while (stack.length > 0) {
      var node = stack.pop();
      if (!node || typeof node !== "object") continue;
      if (node.id !== undefined && node.id !== null) {
        labels[node.id] =
          node.label !== undefined && node.label !== null
            ? String(node.label)
            : String(node.id);
      }
      var children = Array.isArray(node.children) ? node.children : [];
      for (var i = 0; i < children.length; i++) {
        stack.push(children[i]);
      }
    }
    return labels;
  }

  /**
   * 计算内容包围盒（含节点矩形尺寸），供 reset 居中使用。
   * @param {Array<{id:string,x:number,y:number}>} nodes
   * @returns {{contentWidth:number, contentHeight:number}}
   */
  function computeContentSize(nodes) {
    if (!nodes || nodes.length === 0) {
      return { contentWidth: 0, contentHeight: 0 };
    }
    var minX = Infinity;
    var maxX = -Infinity;
    var minY = Infinity;
    var maxY = -Infinity;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      var left = n.x - NODE_WIDTH / 2;
      var right = n.x + NODE_WIDTH / 2;
      var top = n.y - NODE_HEIGHT / 2;
      var bottom = n.y + NODE_HEIGHT / 2;
      if (left < minX) minX = left;
      if (right > maxX) maxX = right;
      if (top < minY) minY = top;
      if (bottom > maxY) maxY = bottom;
    }
    return { contentWidth: maxX - minX, contentHeight: maxY - minY };
  }

  /** 两个触点之间的欧氏距离（用于 pinch 缩放）。 */
  function touchDistance(t1, t2) {
    var dx = t1.clientX - t2.clientX;
    var dy = t1.clientY - t2.clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /** 在容器内渲染「渲染失败」提示（局部失败不扩散，需求 4.5）。 */
  function renderErrorPlaceholder(container, message) {
    var doc = getDocument();
    clearElement(container);
    var box = doc.createElement("div");
    box.className = "mindmap-error";
    box.setAttribute("role", "alert");
    box.textContent = message || "该子模块思维导图渲染失败";
    container.appendChild(box);
  }

  // ---------------------------------------------------------------------------
  // 渲染主体
  // ---------------------------------------------------------------------------

  /**
   * 构造工具栏（放大 / 缩小 / 重置）并返回其中的按钮，便于绑定事件。
   * 每个 render 调用创建自有工具栏，使各子模块思维导图相互独立可控。
   */
  function buildToolbar() {
    var doc = getDocument();
    var toolbar = doc.createElement("div");
    toolbar.className = "mindmap-toolbar";

    function makeButton(action, label, aria) {
      var btn = doc.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-action", action);
      btn.setAttribute("aria-label", aria);
      btn.textContent = label;
      toolbar.appendChild(btn);
      return btn;
    }

    return {
      element: toolbar,
      zoomIn: makeButton("zoom-in", "+", "放大"),
      zoomOut: makeButton("zoom-out", "−", "缩小"),
      reset: makeButton("reset", "重置", "重置视图"),
    };
  }

  /**
   * 绘制思维导图内容到 <g>：先画连线（置于底层），再画节点（覆盖其上）。
   * @param {SVGGElement} group
   * @param {{nodes:Array, edges:Array}} layout
   * @param {Object<string,string>} labels
   */
  function drawContent(group, layout, labels) {
    var nodes = layout.nodes || [];
    var edges = layout.edges || [];

    // 节点坐标索引：id → {x,y}
    var pos = Object.create(null);
    for (var i = 0; i < nodes.length; i++) {
      pos[nodes[i].id] = nodes[i];
    }

    // 连线：每个非根节点一条指向父节点的连线（edge.from=子，edge.to=父）
    var edgeGroup = svgEl("g", { class: "mm-edges" });
    for (var e = 0; e < edges.length; e++) {
      var from = pos[edges[e].from];
      var to = pos[edges[e].to];
      if (!from || !to) continue;
      var line = svgEl("line", {
        class: "mm-edge",
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        stroke: "#94a3b8",
        "stroke-width": 1.5,
      });
      edgeGroup.appendChild(line);
    }
    group.appendChild(edgeGroup);

    // 节点：矩形 + 文本，矩形以 (x,y) 为中心
    var nodeGroup = svgEl("g", { class: "mm-nodes" });
    for (var n = 0; n < nodes.length; n++) {
      var node = nodes[n];
      var g = svgEl("g", {
        class: "mm-node",
        "data-node-id": node.id,
        transform: "translate(" + node.x + ", " + node.y + ")",
      });
      var rect = svgEl("rect", {
        class: "mm-node-rect",
        x: -NODE_WIDTH / 2,
        y: -NODE_HEIGHT / 2,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        rx: 6,
        ry: 6,
        fill: "#ffffff",
        stroke: "#2563eb",
        "stroke-width": 1.5,
      });
      var text = svgEl("text", {
        class: "mm-node-label",
        x: 0,
        y: 0,
        "text-anchor": "middle",
        "dominant-baseline": "central",
        "font-size": 13,
        fill: "#1f2329",
      });
      // 使用 textContent 写入标签，避免任何标记注入
      text.textContent = labels[node.id] !== undefined ? labels[node.id] : String(node.id);
      g.appendChild(rect);
      g.appendChild(text);
      nodeGroup.appendChild(g);
    }
    group.appendChild(nodeGroup);
  }

  /**
   * 为某个渲染实例接入全部交互：滚轮缩放、工具栏按钮、拖拽平移、触摸缩放/平移。
   * 全部缩放 / 平移的状态变换委托给 viewport.js 的纯函数。
   * @returns {Function} 解绑全部事件监听的函数（destroy 使用）
   */
  function bindInteractions(instance, svg, toolbar) {
    var win = getWindow();
    var vp = getViewport();
    var teardown = [];

    function on(target, type, handler, opts) {
      if (!target || typeof target.addEventListener !== "function") return;
      target.addEventListener(type, handler, opts);
      teardown.push(function () {
        target.removeEventListener(type, handler, opts);
      });
    }

    // —— 工具栏按钮：放大 / 缩小 / 重置 ——（需求 10.1, 10.2, 10.7）
    if (toolbar) {
      on(toolbar.zoomIn, "click", function () {
        if (!vp) return;
        instance.applyViewport(vp.zoomIn(instance.getState()));
      });
      on(toolbar.zoomOut, "click", function () {
        if (!vp) return;
        instance.applyViewport(vp.zoomOut(instance.getState()));
      });
      on(toolbar.reset, "click", function () {
        if (!vp) return;
        instance.applyViewport(vp.reset(instance.getBounds()));
      });
    }

    // —— 鼠标滚轮缩放 ——（需求 10.1, 10.2）
    on(
      svg,
      "wheel",
      function (event) {
        if (!vp) return;
        if (typeof event.preventDefault === "function") event.preventDefault();
        if (event.deltaY < 0) {
          instance.applyViewport(vp.zoomIn(instance.getState()));
        } else if (event.deltaY > 0) {
          instance.applyViewport(vp.zoomOut(instance.getState()));
        }
      },
      { passive: false }
    );

    // —— 鼠标拖拽平移 ——（需求 10.3）
    // 拖拽期间在 window 上监听 mousemove / mouseup，松开即解绑，避免跨实例干扰。
    var dragging = false;
    var lastX = 0;
    var lastY = 0;
    var moveBinding = null;
    var upBinding = null;

    function onMouseMove(event) {
      if (!dragging || !vp) return;
      var dx = event.clientX - lastX;
      var dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      instance.applyViewport(vp.pan(instance.getState(), dx, dy));
    }

    function endDrag() {
      dragging = false;
      if (moveBinding) {
        moveBinding();
        moveBinding = null;
      }
      if (upBinding) {
        upBinding();
        upBinding = null;
      }
    }

    on(svg, "mousedown", function (event) {
      dragging = true;
      lastX = event.clientX;
      lastY = event.clientY;
      if (typeof event.preventDefault === "function") event.preventDefault();
      // 动态绑定 window 监听，并记录解绑函数
      if (win && typeof win.addEventListener === "function") {
        win.addEventListener("mousemove", onMouseMove);
        win.addEventListener("mouseup", endDrag);
        moveBinding = function () {
          win.removeEventListener("mousemove", onMouseMove);
        };
        upBinding = function () {
          win.removeEventListener("mouseup", endDrag);
        };
      }
    });
    teardown.push(endDrag);

    // —— 移动端触摸手势 ——（需求 11.5：双指 pinch 缩放、单指拖拽平移）
    var touchPanning = false;
    var touchLastX = 0;
    var touchLastY = 0;
    var pinching = false;
    var pinchStartDist = 0;
    var pinchStartScale = 1;

    on(svg, "touchstart", function (event) {
      var touches = event.touches || [];
      if (touches.length === 1) {
        touchPanning = true;
        pinching = false;
        touchLastX = touches[0].clientX;
        touchLastY = touches[0].clientY;
      } else if (touches.length >= 2) {
        pinching = true;
        touchPanning = false;
        pinchStartDist = touchDistance(touches[0], touches[1]);
        pinchStartScale = instance.getState().scale;
      }
    });

    on(
      svg,
      "touchmove",
      function (event) {
        if (!vp) return;
        var touches = event.touches || [];
        if (pinching && touches.length >= 2) {
          if (typeof event.preventDefault === "function") event.preventDefault();
          var dist = touchDistance(touches[0], touches[1]);
          if (pinchStartDist > 0) {
            var ratio = dist / pinchStartDist;
            // 连续缩放：以 viewport.clampScale 约束至 [0.25, 4.0]，保持与缩放区间不变量一致
            var nextScale = vp.clampScale(pinchStartScale * ratio);
            var state = instance.getState();
            instance.applyViewport({
              scale: nextScale,
              translateX: state.translateX,
              translateY: state.translateY,
            });
          }
        } else if (touchPanning && touches.length === 1) {
          if (typeof event.preventDefault === "function") event.preventDefault();
          var dx = touches[0].clientX - touchLastX;
          var dy = touches[0].clientY - touchLastY;
          touchLastX = touches[0].clientX;
          touchLastY = touches[0].clientY;
          instance.applyViewport(vp.pan(instance.getState(), dx, dy));
        }
      },
      { passive: false }
    );

    on(svg, "touchend", function (event) {
      var touches = event.touches || [];
      if (touches.length === 0) {
        touchPanning = false;
        pinching = false;
      } else if (touches.length === 1) {
        // 由 pinch 退回单指：重新进入平移模式
        pinching = false;
        touchPanning = true;
        touchLastX = touches[0].clientX;
        touchLastY = touches[0].clientY;
      }
    });

    return function destroy() {
      for (var i = 0; i < teardown.length; i++) {
        try {
          teardown[i]();
        } catch (err) {
          /* 解绑失败忽略，不影响其他清理 */
        }
      }
      teardown.length = 0;
    };
  }

  /**
   * 在容器内以 SVG 绘制思维导图，并接入交互。
   *
   * 自包含：每次调用清空容器并重建 DOM、维护自有视口状态与事件监听，
   * 因此任一容器的渲染失败被 try/catch 隔离，不影响其他子模块视图（需求 4.5）。
   *
   * @param {HTMLElement} container 渲染容器
   * @param {Object|null|undefined} root 思维导图根节点（MindMapNode）
   * @param {Object} [options] { createToolbar?: boolean }，默认创建工具栏
   * @returns {Object|null} 渲染实例（含 applyViewport / getState / getBounds / destroy），失败返回 null
   */
  function render(container, root, options) {
    var doc = getDocument();
    if (!container || !doc) {
      return null;
    }
    var opts = options || {};
    var createToolbar = opts.createToolbar !== false;

    try {
      var layoutApi = getLayout();
      if (!layoutApi || typeof layoutApi.layoutTree !== "function") {
        throw new Error("mindmapLayout 不可用：GigViz.mindmapLayout.layoutTree 缺失");
      }
      var vp = getViewport();

      var layout = layoutApi.layoutTree(root);
      var labels = collectLabels(root);
      var contentSize = computeContentSize(layout.nodes);

      // 重建容器内容
      clearElement(container);

      // 工具栏（自有，置于 SVG 之前）
      var toolbar = null;
      if (createToolbar) {
        toolbar = buildToolbar();
        container.appendChild(toolbar.element);
      }

      // SVG 画布 + 承载内容的 <g>（视口变换作用于此 <g>）
      var svg = svgEl("svg", {
        class: "mm-svg",
        width: "100%",
        height: "100%",
        role: "img",
      });
      var group = svgEl("g", { class: "mm-viewport" });
      svg.appendChild(group);
      container.appendChild(svg);

      drawContent(group, layout, labels);

      // —— 实例状态与方法 ——
      var state = vp && typeof vp.initialViewport === "function"
        ? vp.initialViewport()
        : { scale: 1.0, translateX: 0, translateY: 0 };

      var instance = {
        container: container,
        svg: svg,
        group: group,
        /** 读取当前视口状态（返回副本，避免外部直接改写内部状态）。 */
        getState: function () {
          return {
            scale: state.scale,
            translateX: state.translateX,
            translateY: state.translateY,
          };
        },
        /** 读取内容 / 可视区域尺寸，供 reset 居中（运行时读取容器实际尺寸）。 */
        getBounds: function () {
          return {
            contentWidth: contentSize.contentWidth,
            contentHeight: contentSize.contentHeight,
            viewportWidth: container.clientWidth || 0,
            viewportHeight: container.clientHeight || 0,
          };
        },
        /**
         * 应用视口变换：记录新状态并通过 SVG transform 作用于 <g>。
         * transform 顺序为 translate 后 scale，与 viewport 纯函数语义一致。
         * @param {{scale:number,translateX:number,translateY:number}} next
         */
        applyViewport: function (next) {
          if (next && typeof next === "object") {
            state = {
              scale: next.scale,
              translateX: next.translateX,
              translateY: next.translateY,
            };
          }
          group.setAttribute(
            "transform",
            "translate(" +
              state.translateX +
              ", " +
              state.translateY +
              ") scale(" +
              state.scale +
              ")"
          );
        },
        destroy: function () {
          if (typeof instance._teardown === "function") {
            instance._teardown();
          }
        },
      };

      // 应用初始视口（100%，无平移），并接入交互
      instance.applyViewport(state);
      instance._teardown = bindInteractions(instance, svg, toolbar);

      // 记录为当前实例，供模块级 applyViewport(state) 委托
      currentInstance = instance;
      return instance;
    } catch (err) {
      // 渲染失败：在该容器内显示提示，隔离故障（需求 4.5）
      renderErrorPlaceholder(container, "该子模块思维导图渲染失败");
      return null;
    }
  }

  /** 最近一次成功渲染的实例，供模块级 applyViewport 委托。 */
  var currentInstance = null;

  /**
   * 对最近一次成功渲染的实例应用视口变换（符合设计接口 applyViewport(state)）。
   * 各实例同时通过自身的 instance.applyViewport 独立维护状态。
   * @param {{scale:number,translateX:number,translateY:number}} state
   */
  function applyViewport(state) {
    if (currentInstance && typeof currentInstance.applyViewport === "function") {
      currentInstance.applyViewport(state);
    }
  }

  // ---------------------------------------------------------------------------
  // 暴露
  // ---------------------------------------------------------------------------

  var MindMapRenderer = {
    render: render,
    applyViewport: applyViewport,
  };

  // 运行时：挂载到全局 GigViz 命名空间（经典脚本，file:// 兼容）
  global.GigViz = global.GigViz || {};
  global.GigViz.MindMapRenderer = MindMapRenderer;

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本下 module 未定义将跳过
  if (typeof module !== "undefined" && module.exports) {
    module.exports = MindMapRenderer;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
