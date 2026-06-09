/**
 * Data_Loader —— 运行时数据加载器（核心层 · src/core/dataLoader.js）—— 任务 4.4（知识图谱重构版）。
 *
 * 职责（设计「数据加载策略」/「Components and Interfaces: Data_Loader」/「数据清单 Manifest」）：
 *   - loadScript(path, timeoutMs)：动态创建 <script src=path> 注入文档，监听 onload/onerror
 *     与超时，返回 Promise。这是兼容 file:// 的核心手段——动态注入经典脚本不受 Origin=null
 *     的 CORS 限制（区别于 fetch / ESM import）。数据文件为「自注册经典脚本」，其执行时会调用
 *     全局 GigViz.registerNode(...) / GigViz.registerEdges([...]) 将自身数据推入注册表。
 *   - loadAll(manifest, timeoutMs, options)：按 manifest（{ nodes:[...], edges:[...] }）逐文件
 *     独立加载——先加载 nodes 组、再加载 edges 组。每个文件：加载成功 → 记入 loaded；
 *     加载失败 / 超时 → 调用 Registry.recordModuleError(path, reason) 记录并记入 failed、跳过，
 *     不影响其余文件（故障隔离，需求 1.6、12.4）。返回 LoadReport { loaded, failed }。
 *
 * 职责单一（仅加载 + 加载失败记录，不做数据解析/校验）：
 *   数据文件是自注册脚本——节点文件加载时其内部调用 GigViz.registerNode(...)，边文件调用
 *   GigViz.registerEdges([...])。因此 loadAll 不解析、不校验数据，仅负责「按序注入脚本 + 记录
 *   加载失败」。数据有效性由两道关口承担：
 *     1) registry 的边对账（getEdges() 读取时过滤悬挂边/自环/非法 type 并记录）；
 *     2) 消费方（如 graphView 初始化前）按需调用 Schema.validateGraph 做整图校验。
 *   节点经 registerNode 入表时仅校验 id；本任务不在加载后追加 Schema.validateNode 记录，保持
 *   「加载」与「校验」职责解耦（见任务 4.4 推荐方案）。
 *
 * 加载顺序（先 nodes 后 edges）：
 *   注册表的边对账（getEdges）与加载顺序无关，但先加载节点更直观、便于边在读取时对账命中。
 *   故 loadAll 串行先跑完 nodes 组再跑 edges 组；各文件成功/失败彼此独立。
 *
 * 可测性：
 *   loadAll 接受可选的 options.loadScript 作为「脚本执行器」注入点。默认使用本模块的 loadScript
 *   （真实 DOM 注入）；测试可传入自定义执行器，在无真实远程脚本执行的环境下模拟「文件加载成功
 *   并自注册数据」「文件缺失/超时（reject）」等行为，从而验证加载编排与故障隔离逻辑，而无需在
 *   jsdom 下真正注入并执行远程脚本。
 *
 * 运行时 / 测试双形态（与 registry.js / schema.js / router.js 一致）：
 *   - 运行时（浏览器，含 file://）：以「经典脚本」被 index.html 通过 <script src> 引入，执行
 *     下方 IIFE 后挂载到全局命名空间 GigViz.DataLoader。经典脚本不能含顶层 ESM import/export。
 *   - 测试（Vitest + jsdom）：以副作用导入加载本文件后通过 globalThis.GigViz.DataLoader 访问；
 *     同时提供 CommonJS module.exports 互操作。
 *
 * @typedef {Object} Manifest
 * @property {string[]} nodes 节点数据文件相对路径列表
 * @property {string[]} edges 边数据文件相对路径列表
 *
 * @typedef {Object} LoadReport
 * @property {string[]} loaded 成功加载（脚本注入成功）的文件路径
 * @property {Array<{path: string, reason: string}>} failed 加载失败/超时的文件
 */
(function (global) {
  "use strict";

  var GigViz = (global.GigViz = global.GigViz || {});

  /** 单文件默认超时（毫秒），对应需求 1.6「读取耗时超过 5 秒视为失败」。 */
  var DEFAULT_TIMEOUT_MS = 5000;

  /**
   * 解析有效的超时值；非正数或非数字时回退到默认值。
   * @param {*} timeoutMs
   * @returns {number}
   */
  function resolveTimeout(timeoutMs) {
    return typeof timeoutMs === "number" && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_TIMEOUT_MS;
  }

  /**
   * 动态注入单个 <script> 并监听 onload / onerror / 超时。
   *
   * 成功（onload）→ resolve(path)；失败（onerror）或超时 → reject(Error)。
   * 无论成败都会移除已注入的 <script> 节点并清理定时器（自注册副作用已在脚本执行时落地，
   * 移除节点不影响已注册数据）。动态注入经典脚本兼容 file:// 与静态服务器双协议。
   *
   * @param {string} path 数据文件相对路径
   * @param {number} [timeoutMs] 超时毫秒数（默认 5000）
   * @returns {Promise<string>} 成功时以 path 兑现
   */
  function loadScript(path, timeoutMs) {
    var timeout = resolveTimeout(timeoutMs);
    return new Promise(function (resolve, reject) {
      var doc = typeof document !== "undefined" ? document : global.document;
      if (!doc || typeof doc.createElement !== "function") {
        reject(new Error("document 不可用，无法注入脚本：" + path));
        return;
      }

      var script = doc.createElement("script");
      var settled = false;
      var timer = null;

      function cleanup() {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        script.onload = null;
        script.onerror = null;
        if (script.parentNode) {
          script.parentNode.removeChild(script);
        }
      }

      function succeed() {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(path);
      }

      function fail(reason) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(reason));
      }

      script.onload = function () {
        succeed();
      };
      script.onerror = function () {
        fail("脚本加载失败（onerror）：" + path);
      };
      timer = setTimeout(function () {
        fail("脚本加载超时（>" + timeout + "ms）：" + path);
      }, timeout);

      script.src = path;
      script.async = true;
      var mount = doc.head || doc.documentElement || doc.body;
      mount.appendChild(script);
    });
  }

  /**
   * 记录一次文件级加载失败：写入注册表错误列表并追加到报告。
   * @param {string} path 失败文件路径
   * @param {string} reason 失败原因
   * @param {object|undefined} Registry
   * @param {LoadReport} report
   */
  function recordFailure(path, reason, Registry, report) {
    if (Registry && typeof Registry.recordModuleError === "function") {
      Registry.recordModuleError(path, reason);
    }
    report.failed.push({ path: path, reason: reason });
  }

  /**
   * 加载单个数据文件：注入脚本（成功记入 loaded / 失败记录并跳过）。
   * 全程将异常局部化，确保任一文件的失败不会中断 loadAll 对其余文件的处理（故障隔离）。
   *
   * @param {string} path
   * @param {(path: string, timeoutMs: number) => Promise<*>} inject 脚本执行器
   * @param {number} timeout
   * @param {object|undefined} Registry
   * @param {LoadReport} report
   * @returns {Promise<void>}
   */
  function loadOne(path, inject, timeout, Registry, report) {
    return Promise.resolve()
      .then(function () {
        return inject(path, timeout);
      })
      .then(
        function () {
          report.loaded.push(path);
        },
        function (err) {
          var reason = err && err.message ? err.message : String(err);
          recordFailure(path, reason, Registry, report);
        }
      );
  }

  /**
   * 按 manifest 逐文件独立加载全部节点 / 边数据文件。
   *
   * 顺序处理（nodes 组在前、edges 组在后）：数据文件为自注册脚本，加载即执行注册；先加载节点
   * 更直观（边读取时对账命中），故串行先跑完 nodes 再跑 edges。各文件成功/失败彼此独立。
   * manifest.nodes / manifest.edges 缺省或非数组时按空数组处理。
   *
   * @param {Manifest} manifest
   * @param {number} [timeoutMs] 单文件超时（默认 5000，对应需求 1.6）
   * @param {{ loadScript?: (path: string, timeoutMs: number) => Promise<*> }} [options]
   *        可选注入点：覆盖脚本执行器以支持测试（默认使用真实 DOM 注入的 loadScript）
   * @returns {Promise<LoadReport>}
   */
  function loadAll(manifest, timeoutMs, options) {
    options = options || {};
    var inject =
      typeof options.loadScript === "function" ? options.loadScript : loadScript;
    var timeout = resolveTimeout(timeoutMs);
    var Registry = (global.GigViz || {}).Registry;

    var report = { loaded: [], failed: [] };

    var nodePaths =
      manifest && Array.isArray(manifest.nodes) ? manifest.nodes : [];
    var edgePaths =
      manifest && Array.isArray(manifest.edges) ? manifest.edges : [];

    function runSequential(paths) {
      return paths.reduce(function (chain, path) {
        return chain.then(function () {
          return loadOne(path, inject, timeout, Registry, report);
        });
      }, Promise.resolve());
    }

    // 先加载节点文件，再加载边文件。
    return runSequential(nodePaths)
      .then(function () {
        return runSequential(edgePaths);
      })
      .then(function () {
        return report;
      });
  }

  var DataLoader = {
    loadScript: loadScript,
    loadAll: loadAll,
    DEFAULT_TIMEOUT_MS: DEFAULT_TIMEOUT_MS,
  };

  // 运行时：挂载到全局 GigViz 命名空间（经典脚本，file:// 兼容）
  GigViz.DataLoader = DataLoader;

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本下 module 未定义将跳过
  if (typeof module !== "undefined" && module.exports) {
    module.exports = DataLoader;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
