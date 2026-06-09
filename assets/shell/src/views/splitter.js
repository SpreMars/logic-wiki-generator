/*
 * splitter.js —— 主视图可拖拽分隔条（src/views/splitter.js）
 *
 * 职责：
 *   在图谱画布（#graph-canvas）与词条侧栏（#wiki-panel）之间提供一条可拖动的竖向分隔条
 *   （#view-splitter），拖动它即时调节左右宽度比例——通过更新根元素上的 CSS 变量
 *   `--wiki-width`（词条侧栏宽度）实现；图谱画布以 flex:1 占据剩余宽度。
 *
 *   词条侧栏与分隔条默认隐藏；nodeWikiView 打开/关闭词条时，本模块据 #wiki-panel 的可见性
 *   同步显示/隐藏分隔条（用 MutationObserver 监听 hidden 属性变化）。拖动结束后通知图谱
 *   渲染器重算尺寸（GraphRenderer.resetView 兜底，或 cy.resize——此处用 resetView 的 fit）。
 *
 * 交互：
 *   - 鼠标按下分隔条 → 进入拖动；移动时按指针 x 计算词条宽度 = 主视图右边缘 − 指针 x，
 *     约束在 [MIN, 主视图宽度 − MIN_GRAPH] 内；松开结束。
 *   - 触摸（移动端）同理（pointer 事件统一处理）。
 *   - 拖动中禁用文本选择、给分隔条加 .is-dragging 高亮。
 *
 * 运行时形态：兼容 file:// 的经典脚本，挂载到 GigViz.splitter（提供 start()）。
 *   由 app.js 在启动时调用 GigViz.splitter.start()；无相关容器时安全跳过、不抛。
 */
(function (global) {
  "use strict";

  var GigViz = (global.GigViz = global.GigViz || {});

  /** 词条侧栏最小宽度（px）。 */
  var MIN_WIKI = 240;
  /** 图谱画布最小宽度（px），保证拖动时图谱不被压没。 */
  var MIN_GRAPH = 280;
  /** 词条侧栏宽度 CSS 变量名（base.css 的 .wiki-panel 用其驱动宽度）。 */
  var WIKI_WIDTH_VAR = "--wiki-width";

  function getDocument() {
    if (typeof document !== "undefined" && document) return document;
    return (global && global.document) || null;
  }

  function isElement(node) {
    return !!node && typeof node === "object" && node.nodeType === 1;
  }

  function getGraphRenderer() {
    return (GigViz && GigViz.GraphRenderer) || null;
  }

  /** 设置词条侧栏宽度（写入根元素 CSS 变量）。 */
  function setWikiWidth(doc, px) {
    doc.documentElement.style.setProperty(WIKI_WIDTH_VAR, px + "px");
  }

  /** 拖动/调整结束后通知图谱重算尺寸并自适应（保持图谱填满左侧）。 */
  function notifyGraphResize() {
    var renderer = getGraphRenderer();
    if (renderer && typeof renderer.resetView === "function") {
      // resetView 内部 fit；用 rAF 等布局稳定后再 fit，避免读到旧尺寸。
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(function () {
          try {
            renderer.resetView();
          } catch (e) {}
        });
      } else {
        try {
          renderer.resetView();
        } catch (e) {}
      }
    }
  }

  /**
   * 启动分隔条交互。
   * @param {{ viewRoot?: Element, splitter?: Element, wikiPanel?: Element }} [opts]
   */
  function start(opts) {
    opts = opts || {};
    var doc = getDocument();
    if (!doc) return;

    // 主视图容器：双模式重构后图谱主视图 id 为 #graph-mode（曾名 #view-root，仍兼容回退）。
    var viewRoot =
      isElement(opts.viewRoot)
        ? opts.viewRoot
        : doc.getElementById("graph-mode") || doc.getElementById("view-root");
    var splitter = isElement(opts.splitter) ? opts.splitter : doc.getElementById("view-splitter");
    var wikiPanel = isElement(opts.wikiPanel) ? opts.wikiPanel : doc.getElementById("wiki-panel");
    if (!isElement(viewRoot) || !isElement(splitter) || !isElement(wikiPanel)) return;

    // —— 同步分隔条可见性：词条隐藏时分隔条也隐藏 ——
    function syncSplitterVisibility() {
      splitter.hidden = !!wikiPanel.hidden;
    }
    syncSplitterVisibility();

    if (typeof MutationObserver === "function") {
      var mo = new MutationObserver(syncSplitterVisibility);
      mo.observe(wikiPanel, { attributes: true, attributeFilter: ["hidden"] });
    }

    // —— 拖动逻辑 ——
    var dragging = false;

    function clampWikiWidth(px) {
      var total = viewRoot.getBoundingClientRect().width || 0;
      var max = total - MIN_GRAPH;
      if (max < MIN_WIKI) max = MIN_WIKI; // 极窄视口兜底
      if (px < MIN_WIKI) px = MIN_WIKI;
      if (px > max) px = max;
      return px;
    }

    function onPointerMove(ev) {
      if (!dragging) return;
      var clientX =
        typeof ev.clientX === "number"
          ? ev.clientX
          : ev.touches && ev.touches[0]
          ? ev.touches[0].clientX
          : null;
      if (clientX === null) return;
      var rect = viewRoot.getBoundingClientRect();
      // 词条在右侧：宽度 = 主视图右边缘 − 指针 x（减去分隔条自身宽度近似忽略）
      var wikiWidth = clampWikiWidth(rect.right - clientX);
      setWikiWidth(doc, Math.round(wikiWidth));
      if (ev.cancelable) ev.preventDefault();
    }

    function endDrag() {
      if (!dragging) return;
      dragging = false;
      splitter.classList.remove("is-dragging");
      if (doc.body) doc.body.style.userSelect = "";
      doc.removeEventListener("pointermove", onPointerMove);
      doc.removeEventListener("pointerup", endDrag);
      doc.removeEventListener("mousemove", onPointerMove);
      doc.removeEventListener("mouseup", endDrag);
      doc.removeEventListener("touchmove", onPointerMove);
      doc.removeEventListener("touchend", endDrag);
      notifyGraphResize();
    }

    function startDrag(ev) {
      if (wikiPanel.hidden) return; // 词条未打开时不可拖
      dragging = true;
      splitter.classList.add("is-dragging");
      if (doc.body) doc.body.style.userSelect = "none";
      // pointer 事件优先；同时挂 mouse/touch 以兼容旧环境
      doc.addEventListener("pointermove", onPointerMove);
      doc.addEventListener("pointerup", endDrag);
      doc.addEventListener("mousemove", onPointerMove);
      doc.addEventListener("mouseup", endDrag);
      doc.addEventListener("touchmove", onPointerMove, { passive: false });
      doc.addEventListener("touchend", endDrag);
      if (ev.cancelable) ev.preventDefault();
    }

    splitter.addEventListener("pointerdown", startDrag);
    splitter.addEventListener("mousedown", startDrag);
    splitter.addEventListener("touchstart", startDrag, { passive: false });

    // 双击分隔条：恢复默认宽度
    splitter.addEventListener("dblclick", function () {
      setWikiWidth(doc, 360);
      notifyGraphResize();
    });
  }

  var splitter = { start: start };
  GigViz.splitter = splitter;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = splitter;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
