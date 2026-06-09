/**
 * Route_Controller —— 基于 hash 的单页应用路由控制器（任务 4.1，图谱路由）。
 *
 * 运行时形态：兼容 `file://` 的「经典脚本」。本文件以 `<script src>` 形式被
 * index.html 直接加载（不依赖 ESM / fetch，规避 file:// 下 Origin=null 的 CORS 限制，
 * 见 design.md「数据加载策略」）。因此本文件不使用 ESM 的 `import` / `export` 关键字
 * （顶层 `export` 在经典脚本中属语法错误，会导致整文件无法执行）。
 *
 * 对外暴露：
 *   - 运行时：挂载到全局命名空间 `GigViz.Router`（如 `GigViz.Router.parse`）。
 *   - 测试：Vitest 以副作用方式 `import` 本文件后，从 `globalThis.GigViz.Router`
 *     读取纯函数；同时提供 CommonJS `module.exports` 互操作（Node/CJS 环境）。
 *
 * `parse` / `serialize` 为无副作用纯函数（不读写 window / location），二者互为逆，
 * 满足往返一致性（design.md Property 1）。
 *
 * 路由表（hash → Route）：
 *   `#/graph` 或空 hash 或 `#/`     → { view:'graph', params:{} }
 *   `#/graph?focus=<nodeId>`        → { view:'graph', params:{ focus:<nodeId> } }
 *   `#/node/<nodeId>`               → { view:'node',  params:{ nodeId:<nodeId> } }
 *   `#/wiki`                        → { view:'wiki',  params:{} }
 *   `#/wiki/node/<nodeId>`          → { view:'wikiNode', params:{ nodeId:<nodeId> } }
 *   其他                            → { view:'notFound', params:{ raw:<原始 hash> } }
 *
 * 说明：
 *   - nodeId / focus 形如 `gsalary:payment`（含冒号等特殊字符），序列化时整体
 *     `encodeURIComponent`，解析时 `decodeURIComponent`，确保往返一致。
 *   - query 段中 `focus` 的值若包含非法百分号转义（无法 decode）→ notFound，不抛异常。
 *   - 空字符串的 focus 归一化为「无 focus」（serialize 与 parse 两侧一致处理）。
 *
 * @typedef {Object} Route
 * @property {'graph'|'node'|'wiki'|'wikiNode'|'notFound'} view
 * @property {Object} params  { focus?:string } | { nodeId:string } | { raw:string }
 */
(function (global) {
  "use strict";

  // ---------------------------------------------------------------------------
  // 纯函数：解析与序列化（无副作用，互为逆）
  // ---------------------------------------------------------------------------

  /** 安全解码单个片段；遇到非法百分号转义返回 null（不抛异常）。 */
  function safeDecode(segment) {
    try {
      return decodeURIComponent(segment);
    } catch (e) {
      return null;
    }
  }

  /** 编码片段，确保 `/`、`#`、`?`、`:`、`&`、`=` 等不破坏 hash 结构。 */
  function encodeSegment(value) {
    return encodeURIComponent(String(value));
  }

  /** 构造 notFound 路由，保留原始 hash 供视图层显示「无效路径」提示（需求 10.5）。 */
  function notFound(originalHash) {
    return {
      view: "notFound",
      params: { raw: originalHash == null ? "" : String(originalHash) },
    };
  }

  /**
   * 从 query 串中取出某个参数的（已解码）值。
   * @param {string} queryPart 形如 `focus=gsalary%3Apayment&x=1`
   * @param {string} key 参数名
   * @returns {string|null|undefined} 解码后的值；解码失败返回 null；不存在返回 undefined。
   */
  function getQueryParam(queryPart, key) {
    var pairs = queryPart.split("&");
    for (var i = 0; i < pairs.length; i++) {
      var pair = pairs[i];
      if (pair === "") {
        continue;
      }
      var eq = pair.indexOf("=");
      var rawKey = eq === -1 ? pair : pair.slice(0, eq);
      if (rawKey !== key) {
        continue;
      }
      var rawValue = eq === -1 ? "" : pair.slice(eq + 1);
      return safeDecode(rawValue); // null 表示非法转义
    }
    return undefined; // 不存在
  }

  /**
   * 将 hash 字符串解析为 Route（纯函数，无副作用）。
   * 空 hash / `#/` / `#/graph` → graph；无法匹配 → notFound；解析过程不抛异常。
   * @param {string} hash 形如 `#/graph?focus=gsalary%3Apayment`，可带或不带前导 `#`。
   * @returns {Route}
   */
  function parse(hash) {
    var raw = hash == null ? "" : String(hash);

    // 归一化：去掉单个前导 '#'，再去掉单个前导 '/'
    if (raw.charAt(0) === "#") {
      raw = raw.slice(1);
    }
    if (raw.charAt(0) === "/") {
      raw = raw.slice(1);
    }

    // 分离 path 与 query（首个 '?' 之后为 query）
    var qIndex = raw.indexOf("?");
    var pathPart = qIndex === -1 ? raw : raw.slice(0, qIndex);
    var queryPart = qIndex === -1 ? "" : raw.slice(qIndex + 1);

    // 空路径 或 'graph' → 全局图谱视图（可选 focus）
    if (pathPart === "" || pathPart === "graph") {
      if (queryPart !== "") {
        var focus = getQueryParam(queryPart, "focus");
        if (focus === null) {
          // focus 值含非法百分号转义
          return notFound(hash);
        }
        if (typeof focus === "string" && focus !== "") {
          return { view: "graph", params: { focus: focus } };
        }
      }
      return { view: "graph", params: {} };
    }

    // 'wiki' → Wiki 模式（目录树 + 详情）；'wiki/node/<id>' → Wiki 模式并打开某节点详情
    if (pathPart === "wiki") {
      return { view: "wiki", params: {} };
    }
    var wikiSegments = pathPart.split("/");
    if (wikiSegments[0] === "wiki" && wikiSegments[1] === "node") {
      if (wikiSegments.length === 3 && wikiSegments[2] !== "") {
        var wikiNodeId = safeDecode(wikiSegments[2]);
        if (wikiNodeId === null) {
          return notFound(hash);
        }
        return { view: "wikiNode", params: { nodeId: wikiNodeId } };
      }
      return notFound(hash);
    }

    // node/<nodeId>：nodeId 经 encodeURIComponent 后不含 '/'，故恰为两段
    var segments = pathPart.split("/");
    if (segments[0] === "node") {
      if (segments.length === 2 && segments[1] !== "") {
        var nodeId = safeDecode(segments[1]);
        if (nodeId === null) {
          return notFound(hash);
        }
        return { view: "node", params: { nodeId: nodeId } };
      }
      return notFound(hash);
    }

    // 其余 → notFound
    return notFound(hash);
  }

  /**
   * 将 Route 序列化为 hash 字符串（parse 的逆，纯函数）。
   * 对合法 graph（含可选 focus）与 node(nodeId)，满足 parse(serialize(r)) 等价于 r。
   * @param {Route} route
   * @returns {string} 形如 `#/node/gsalary%3Apayment`
   */
  function serialize(route) {
    if (!route || typeof route !== "object" || !route.view) {
      return "#/graph";
    }
    var params = route.params || {};

    switch (route.view) {
      case "graph": {
        var focus = params.focus;
        if (typeof focus === "string" && focus !== "") {
          return "#/graph?focus=" + encodeSegment(focus);
        }
        return "#/graph";
      }
      case "node":
        return "#/node/" + encodeSegment(params.nodeId);
      case "wiki":
        return "#/wiki";
      case "wikiNode":
        return "#/wiki/node/" + encodeSegment(params.nodeId);
      case "notFound": {
        var rawValue = params.raw;
        if (typeof rawValue === "string" && rawValue !== "") {
          if (rawValue.charAt(0) === "#") {
            return rawValue;
          }
          return "#" + (rawValue.charAt(0) === "/" ? rawValue : "/" + rawValue);
        }
        return "#/graph";
      }
      default:
        return "#/graph";
    }
  }

  // ---------------------------------------------------------------------------
  // 副作用部分：视图注册 / 导航 / 启动（依赖 window，仅运行时使用）
  // ---------------------------------------------------------------------------

  /** 视图渲染回调表：view 名称 → renderFn(params, route)。 */
  var views = Object.create(null);
  /** 当前已渲染的路由。 */
  var currentRoute = null;

  /** 取得 window（浏览器运行时存在；测试 jsdom 环境亦存在）。 */
  function getWindow() {
    if (typeof window !== "undefined") {
      return window;
    }
    return global.window || null;
  }

  /** 取得当前 location.hash（无 window 时返回空串）。 */
  function getCurrentHash() {
    var win = getWindow();
    return win && win.location ? win.location.hash : "";
  }

  /** 按路由分发到已注册的渲染回调；notFound 未注册时回退到 graph 渲染（视图层据 raw 提示无效路径）。 */
  function dispatch(route) {
    currentRoute = route;
    var renderFn = views[route.view];
    if (!renderFn && route.view === "notFound") {
      renderFn = views.graph;
    }
    if (typeof renderFn === "function") {
      renderFn(route.params, route);
    }
  }

  /** 根据当前 hash 解析并渲染。 */
  function handleRoute() {
    dispatch(parse(getCurrentHash()));
  }

  /**
   * 注册视图渲染回调。
   * @param {string} view
   * @param {(params: Object, route: Route) => void} renderFn
   * @returns {Object} Router（便于链式调用）
   */
  function register(view, renderFn) {
    if (typeof view === "string" && typeof renderFn === "function") {
      views[view] = renderFn;
    }
    return Router;
  }

  /**
   * 跳转到目标路由：仅更新 location.hash（不触发整页刷新），渲染由 hashchange 监听驱动。
   * 若目标 hash 与当前一致（不会触发 hashchange），则直接渲染。
   * @param {Route} route
   * @returns {Object} Router
   */
  function navigate(route) {
    var hash = serialize(route);
    var win = getWindow();
    if (!win || !win.location) {
      // 无 window（异常环境）：直接分发，保证可测试与健壮性
      dispatch(route);
      return Router;
    }
    if (win.location.hash === hash) {
      // hash 未变化不会触发 hashchange，直接渲染（无整页刷新）
      handleRoute();
    } else {
      // 仅修改 hash，浏览器不会整页刷新；由 hashchange 监听触发渲染
      win.location.hash = hash;
    }
    return Router;
  }

  /**
   * 启动路由：监听 hashchange / popstate，并据当前 hash 完成首次渲染
   * （空 hash → graph；合法 hash → 直接渲染对应视图，即深链接；非法 → notFound 回退 graph）。
   * @returns {Object} Router
   */
  function start() {
    var win = getWindow();
    if (win && typeof win.addEventListener === "function") {
      win.addEventListener("hashchange", handleRoute);
      win.addEventListener("popstate", handleRoute);
    }
    handleRoute();
    return Router;
  }

  /** @returns {Route|null} 当前已渲染的路由（供视图/调试使用）。 */
  function getCurrentRoute() {
    return currentRoute;
  }

  // ---------------------------------------------------------------------------
  // 暴露
  // ---------------------------------------------------------------------------

  var Router = {
    parse: parse,
    serialize: serialize,
    register: register,
    navigate: navigate,
    start: start,
    getCurrentRoute: getCurrentRoute,
  };

  // 运行时：挂载到全局 GigViz 命名空间（经典脚本，file:// 兼容）
  global.GigViz = global.GigViz || {};
  global.GigViz.Router = Router;

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本下 module 未定义将跳过
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Router;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
