/*
 * EventBus —— 轻量发布订阅事件总线（src/core/eventBus.js）
 * 任务 3.6 / 设计「Architecture: eventBus.js 事件总线」
 *
 * 职责：
 *   - 提供 on / off / emit 三个方法，供视图层与数据加载器之间解耦通知使用
 *     （如 dataLoader 加载完成后 emit 事件，视图 on 监听后刷新），避免模块间直接相互引用，
 *     从而维持「数据 → 注册表 → 视图」单向数据流与模块隔离（需求 1.3、12.3）。
 *   - 实现保持极简：以「事件名 -> 处理函数集合」的映射存储订阅，emit 时同步逐个调用。
 *
 * 运行时 / 测试双形态（与 registry.js / router.js 一致）：
 *   - 运行时（浏览器，含 file://）：本文件以「经典脚本」被 index.html 通过 <script src> 引入，
 *     执行下方 IIFE 后挂载到全局命名空间 `GigViz.EventBus`。
 *     经典脚本不能包含顶层 ESM `import` / `export`（否则在 file:// 下整页解析失败），故此处不使用。
 *   - 测试（Vitest + jsdom）：以「副作用导入」加载本文件——`import "../src/core/eventBus.js"`——
 *     后通过 `globalThis.GigViz.EventBus` 访问；同时提供 CommonJS `module.exports` 互操作。
 */
(function (global) {
  "use strict";

  // 确保全局命名空间存在（多个运行时模块共享同一个 GigViz 对象）
  var GigViz = (global.GigViz = global.GigViz || {});

  /** @type {Object<string, Function[]>} 事件名 -> 处理函数列表 */
  var handlers = Object.create(null);

  /**
   * 订阅事件。
   * @param {string} event 事件名
   * @param {Function} handler 处理函数
   */
  function on(event, handler) {
    if (typeof event !== "string" || typeof handler !== "function") {
      return;
    }
    if (!handlers[event]) {
      handlers[event] = [];
    }
    handlers[event].push(handler);
  }

  /**
   * 取消订阅：移除该事件下与 handler 相等的处理函数。
   * @param {string} event 事件名
   * @param {Function} handler 处理函数
   */
  function off(event, handler) {
    var list = handlers[event];
    if (!list) {
      return;
    }
    handlers[event] = list.filter(function (h) {
      return h !== handler;
    });
  }

  /**
   * 发布事件：同步逐个调用该事件下的处理函数。
   * 遍历前复制订阅列表的快照，避免处理函数在执行中增删订阅影响本次派发。
   * @param {string} event 事件名
   * @param {*} [payload] 传给处理函数的数据
   */
  function emit(event, payload) {
    var list = handlers[event];
    if (!list) {
      return;
    }
    list.slice().forEach(function (handler) {
      handler(payload);
    });
  }

  var EventBus = {
    on: on,
    off: off,
    emit: emit,
  };

  // 运行时：挂载到全局 GigViz 命名空间（经典脚本，file:// 兼容）
  GigViz.EventBus = EventBus;

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本下 module 未定义将跳过
  if (typeof module !== "undefined" && module.exports) {
    module.exports = EventBus;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
