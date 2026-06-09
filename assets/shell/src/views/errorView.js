/*
 * errorView.js —— 错误展示视图（src/views/errorView.js）
 * 任务 8.1 / 设计「Error Handling」章节
 *
 * 职责：
 *   统一提供三种「局部失败不扩散」的错误呈现，供各视图复用，使任一数据/渲染失败
 *   都不破坏整体框架的可交互性：
 *     1. 页面级占位 renderPlaceholder(container, { message, onRetry })
 *        —— 整块区域的错误/加载失败占位，onRetry 存在时渲染重试按钮（需求 1.5、7.7 等）。
 *     2. 区域级空状态 renderEmptyState(container, message)
 *        —— 局部区域的空状态，如「暂无变更记录」「暂无子节点」「该项暂无数据」（需求 7.6、7.8、9.6 等）。
 *     3. 轻量 Toast showToast(message, options)
 *        —— 短暂的瞬时提示（自动消失），如视图切换失败、无效路径提示（需求 2.7、3.4 等）。
 *
 * 安全：所有外部传入的文案均通过 textContent 写入，不使用 innerHTML，避免注入。
 *
 * 运行时 / 测试双形态（与 registry.js 一致）：
 *   - 运行时（浏览器，含 file://）：本文件以「经典脚本」被 index.html 通过 <script src> 引入，
 *     执行下方 IIFE 后挂载到全局命名空间 `GigViz.errorView`。经典脚本不能包含静态 `export`
 *     语句（否则在 file:// 下整页解析失败），故此处不使用 ES `export`。
 *   - 测试（Vitest + jsdom）：以「副作用导入」加载本文件——`import "../src/views/errorView.js"`——
 *     IIFE 运行后通过 `globalThis.GigViz.errorView` 访问被测逻辑。
 */
(function (global) {
  "use strict";

  const GigViz = (global.GigViz = global.GigViz || {});

  // Toast 默认存活时长（毫秒）。<= 0 表示不自动消失。
  const DEFAULT_TOAST_DURATION = 3000;
  // 默认承载 Toast 的容器 id（index.html 已提供 #toast-root）。
  const TOAST_ROOT_ID = "toast-root";

  /**
   * 返回当前运行环境的 document；不可用时返回 null（保证非 DOM 环境下不抛异常）。
   * @returns {Document|null}
   */
  function getDocument() {
    if (typeof document !== "undefined" && document) return document;
    if (global && global.document) return global.document;
    return null;
  }

  /**
   * 判断是否为可用于渲染的 DOM 元素。
   * @param {*} node
   * @returns {boolean}
   */
  function isElement(node) {
    return !!node && typeof node === "object" && node.nodeType === 1;
  }

  /**
   * 清空容器内已有内容（局部刷新前复位）。
   * @param {Element} container
   */
  function clearContainer(container) {
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }
  }

  /**
   * 将任意输入安全转换为展示文案。
   * @param {*} value
   * @param {string} fallback 输入为空时的兜底文案
   * @returns {string}
   */
  function toText(value, fallback) {
    if (typeof value === "string" && value.length > 0) return value;
    return fallback;
  }

  /**
   * 「页面级占位」：在容器内渲染整块区域的错误/加载失败占位。
   *
   * 渲染结构（清空容器后写入）：
   *   <div class="error-placeholder" role="alert">
   *     <p class="error-placeholder__message">{message}</p>
   *     [<button class="error-placeholder__retry">重试</button>]  // 仅当 onRetry 为函数时
   *   </div>
   *
   * @param {Element} container 承载占位的容器元素
   * @param {{ message?: string, onRetry?: () => void, retryLabel?: string }} [options]
   * @returns {Element|null} 渲染出的占位元素；容器非法时返回 null
   */
  function renderPlaceholder(container, options) {
    const doc = getDocument();
    if (!doc || !isElement(container)) return null;

    const opts = options || {};
    clearContainer(container);

    const wrap = doc.createElement("div");
    wrap.className = "error-placeholder";
    wrap.setAttribute("role", "alert");

    const msg = doc.createElement("p");
    msg.className = "error-placeholder__message";
    msg.textContent = toText(opts.message, "加载失败，请稍后重试");
    wrap.appendChild(msg);

    if (typeof opts.onRetry === "function") {
      const retryBtn = doc.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "error-placeholder__retry";
      retryBtn.textContent = toText(opts.retryLabel, "重试");
      retryBtn.addEventListener("click", function () {
        opts.onRetry();
      });
      wrap.appendChild(retryBtn);
    }

    container.appendChild(wrap);
    return wrap;
  }

  /**
   * 「区域级空状态」：在局部区域渲染空状态提示（如「暂无变更记录」「暂无子节点」）。
   *
   * 渲染结构（清空容器后写入）：
   *   <div class="empty-state">
   *     <p class="empty-state__text">{message}</p>
   *   </div>
   *
   * @param {Element} container 承载空状态的区域容器
   * @param {string} message 空状态文案
   * @returns {Element|null} 渲染出的空状态元素；容器非法时返回 null
   */
  function renderEmptyState(container, message) {
    const doc = getDocument();
    if (!doc || !isElement(container)) return null;

    clearContainer(container);

    const wrap = doc.createElement("div");
    wrap.className = "empty-state";

    const text = doc.createElement("p");
    text.className = "empty-state__text";
    text.textContent = toText(message, "暂无数据");
    wrap.appendChild(text);

    container.appendChild(wrap);
    return wrap;
  }

  /**
   * 解析 Toast 的承载容器：优先使用 options.root，其次查找 #toast-root；
   * 都不存在时在 <body> 下创建一个 #toast-root。
   * @param {Document} doc
   * @param {Element} [root]
   * @returns {Element|null}
   */
  function resolveToastRoot(doc, root) {
    if (isElement(root)) return root;
    let el = doc.getElementById(TOAST_ROOT_ID);
    if (!el && doc.body) {
      el = doc.createElement("div");
      el.id = TOAST_ROOT_ID;
      el.className = "toast-root";
      el.setAttribute("aria-live", "polite");
      doc.body.appendChild(el);
    }
    return el;
  }

  /**
   * 「轻量 Toast」：在 #toast-root 显示短暂提示，到时自动消失。
   *
   * 渲染结构（追加到 toast 容器，不影响已有 toast）：
   *   <div class="toast toast--{type}" role="status">
   *     <span class="toast__message">{message}</span>
   *   </div>
   *
   * @param {string} message 提示文案
   * @param {{ type?: 'info'|'error'|'success', duration?: number, root?: Element }} [options]
   *        type 默认 'info'；duration 默认 3000ms，<=0 表示不自动消失；root 可指定承载容器。
   * @returns {{ element: Element, dismiss: () => void }|null}
   *          返回 Toast 元素与手动关闭函数；环境不可用时返回 null。
   */
  function showToast(message, options) {
    const doc = getDocument();
    if (!doc) return null;

    const opts = options || {};
    const root = resolveToastRoot(doc, opts.root);
    if (!isElement(root)) return null;

    const type = toText(opts.type, "info");
    const toast = doc.createElement("div");
    toast.className = "toast toast--" + type;
    toast.setAttribute("role", "status");

    const span = doc.createElement("span");
    span.className = "toast__message";
    span.textContent = toText(message, "操作未成功");
    toast.appendChild(span);

    root.appendChild(toast);

    let timerId = null;
    function dismiss() {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }

    const duration =
      typeof opts.duration === "number" ? opts.duration : DEFAULT_TOAST_DURATION;
    if (duration > 0 && typeof setTimeout === "function") {
      timerId = setTimeout(dismiss, duration);
    }

    return { element: toast, dismiss: dismiss };
  }

  /**
   * 「图库降级列表」：图谱库（vendor）加载/初始化失败时，以列表形态呈现各项目团及其
   * 功能/页面节点入口，使框架保持可交互——点击入口仍可打开对应节点的词条侧栏（需求 13.1、13.2）。
   *
   * 渲染结构（清空容器后写入）：
   *   <div class="graph-fallback" role="region">
   *     <p class="graph-fallback__message">{message}</p>
   *     <div class="graph-fallback__group">                       // 每个项目团一组
   *       <h3 class="graph-fallback__group-title">{name||project}</h3>
   *       <ul class="graph-fallback__node-list">
   *         <li class="graph-fallback__node-item">
   *           <button type="button" class="graph-fallback__node-entry">{name||id}</button>
   *         </li>
   *         ...
   *       </ul>
   *     </div>
   *     ...
   *   </div>
   *
   * 当 projects 为空（非数组或长度为 0）时，改用区域级空状态提示「暂无可展示的模块」。
   *
   * @param {Element} container 承载降级视图的容器元素
   * @param {Array<{ project: string, name?: string, nodes?: Array<{ id: string, name?: string }> }>} projects
   *        按项目团分组的功能/页面节点入口（调用方 graphView 由 Registry.getProjects()/getNodes() 组装）
   * @param {{ onSelectNode?: (nodeId: string) => void, message?: string }} [options]
   *        onSelectNode：点击某节点入口时回调（传入节点 id，用于打开词条侧栏）；message：自定义说明文案。
   * @returns {Element|null} 渲染出的降级视图元素（空状态时为空状态元素）；容器非法时返回 null
   */
  function renderGraphFallback(container, projects, options) {
    const doc = getDocument();
    if (!doc || !isElement(container)) return null;

    const opts = options || {};

    if (!Array.isArray(projects) || projects.length === 0) {
      return renderEmptyState(container, "暂无可展示的模块");
    }

    clearContainer(container);

    const wrap = doc.createElement("div");
    wrap.className = "graph-fallback";
    wrap.setAttribute("role", "region");

    const msg = doc.createElement("p");
    msg.className = "graph-fallback__message";
    msg.textContent = toText(opts.message, "图谱组件加载失败，已切换为列表视图");
    wrap.appendChild(msg);

    const onSelectNode =
      typeof opts.onSelectNode === "function" ? opts.onSelectNode : null;

    for (let i = 0; i < projects.length; i++) {
      const group = projects[i] || {};

      const groupEl = doc.createElement("div");
      groupEl.className = "graph-fallback__group";

      const title = doc.createElement("h3");
      title.className = "graph-fallback__group-title";
      title.textContent = toText(group.name, toText(group.project, "(未知项目)"));
      groupEl.appendChild(title);

      const list = doc.createElement("ul");
      list.className = "graph-fallback__node-list";

      const groupNodes = Array.isArray(group.nodes) ? group.nodes : [];
      for (let j = 0; j < groupNodes.length; j++) {
        const node = groupNodes[j];
        // 入口须有可解析的节点 id 才能打开词条；缺失 id 的项跳过，不影响其余入口。
        if (
          !node ||
          typeof node !== "object" ||
          typeof node.id !== "string" ||
          node.id.length === 0
        ) {
          continue;
        }
        const nodeId = node.id;

        const item = doc.createElement("li");
        item.className = "graph-fallback__node-item";

        const entry = doc.createElement("button");
        entry.type = "button";
        entry.className = "graph-fallback__node-entry";
        entry.textContent = toText(node.name, nodeId);
        entry.addEventListener("click", function () {
          if (onSelectNode) onSelectNode(nodeId);
        });

        item.appendChild(entry);
        list.appendChild(item);
      }

      groupEl.appendChild(list);
      wrap.appendChild(groupEl);
    }

    container.appendChild(wrap);
    return wrap;
  }

  const errorView = {
    renderPlaceholder,
    renderEmptyState,
    showToast,
    renderGraphFallback,
  };

  GigViz.errorView = errorView;
})(typeof globalThis !== "undefined" ? globalThis : this);
