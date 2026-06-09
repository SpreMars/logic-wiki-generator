// 渲染层 · 视口纯函数（任务 5.3）
//
// 提供思维导图的缩放 / 平移 / 重置状态变换。全部为无副作用纯函数：
// 输入一个 ViewportState（或 Bounds），返回一个新的 ViewportState，绝不修改入参，
// 也不读写任何外部状态。便于属性测试（Property 6、7）覆盖。
//
// 运行时 / 测试双形态（与 registry.js、mindmap.js 一致的「双模式暴露」范式）：
//   - 运行时（浏览器，含 file://）：本文件以「经典脚本」被 index.html 通过 <script src> 引入。
//     经典脚本不能包含顶层 ESM `import` / `export`（否则在 file:// 下整页解析失败、脚本不执行、
//     GigViz.viewport 变为 undefined，缩放/平移失效），故此处以 IIFE 包裹全部实现，
//     仅将对象挂载到全局命名空间 `GigViz.viewport`。
//   - 测试（Vitest + jsdom）：测试以「副作用导入」加载本文件——`import "../src/render/viewport.js"`——
//     IIFE 运行后即可通过 `globalThis.GigViz.viewport` 访问纯函数；同时提供 CommonJS
//     `module.exports` 互操作（Node/CJS 环境）。
//
// ViewportState 形如 { scale, translateX, translateY }：
//   - scale      显示比例，约束于 [0.25, 4.0]，初始 1.0
//   - translateX 水平平移量（px）
//   - translateY 垂直平移量（px）
//
// 关联需求：10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7
(function (global) {
  "use strict";

  /** 显示比例下限（25%）。 @type {number} */
  var MIN_SCALE = 0.25;
  /** 显示比例上限（400%）。 @type {number} */
  var MAX_SCALE = 4.0;
  /** 缩放步长（10%）。 @type {number} */
  var ZOOM_STEP = 0.1;
  /** 初始 / 重置显示比例（100%）。 @type {number} */
  var DEFAULT_SCALE = 1.0;

  /**
   * 将比例四舍五入到 2 位小数，消除 0.1 反复累加产生的二进制浮点误差
   * （例如 0.1 + 0.2 = 0.30000000000000004）。本平台合法比例均为 0.05 的整数倍
   * （0.25, 0.35, …, 1.0, …, 4.0），2 位小数足以精确表示且不丢失信息。
   * @param {number} scale
   * @returns {number}
   */
  function roundScale(scale) {
    return Math.round(scale * 100) / 100;
  }

  /**
   * 将显示比例约束至 [0.25, 4.0]。
   * 对任意输入（含越界值、边界值）输出恒落在闭区间内。
   * @param {number} scale
   * @returns {number} 约束后的比例
   */
  function clampScale(scale) {
    if (!(scale > MIN_SCALE)) return MIN_SCALE; // 含 NaN、< 0.25 的情形 → 下限
    if (scale > MAX_SCALE) return MAX_SCALE;
    return scale;
  }

  /**
   * 放大一档：比例增大 10% 步长，上限 4.0；scale 不变量由 clampScale 保证。
   * 已达 4.0 时再放大保持 4.0（到界饱和，需求 10.5）。translateX/translateY 不变。
   * @param {ViewportState} state
   * @returns {ViewportState} 新状态
   */
  function zoomIn(state) {
    return {
      scale: clampScale(roundScale(state.scale + ZOOM_STEP)),
      translateX: state.translateX,
      translateY: state.translateY,
    };
  }

  /**
   * 缩小一档：比例减小 10% 步长，下限 0.25。
   * 已达 0.25 时再缩小保持 0.25（到界饱和，需求 10.6）。translateX/translateY 不变。
   * @param {ViewportState} state
   * @returns {ViewportState} 新状态
   */
  function zoomOut(state) {
    return {
      scale: clampScale(roundScale(state.scale - ZOOM_STEP)),
      translateX: state.translateX,
      translateY: state.translateY,
    };
  }

  /**
   * 平移：在现有平移量上叠加 (dx, dy)，方向与距离与指针位移一致（需求 10.3）。
   * 不改变 scale。
   * @param {ViewportState} state
   * @param {number} dx 水平位移
   * @param {number} dy 垂直位移
   * @returns {ViewportState} 新状态
   */
  function pan(state, dx, dy) {
    return {
      scale: state.scale,
      translateX: state.translateX + dx,
      translateY: state.translateY + dy,
    };
  }

  /**
   * 重置视图：比例还原为 1.0，并将思维导图内容在可视区域内居中（需求 10.7）。
   *
   * Bounds 描述思维导图内容尺寸与可视区域尺寸（缺省字段按 0 处理，保证纯函数对
   * 任意输入都返回有限数值）：
   *   - contentWidth   思维导图内容宽度
   *   - contentHeight  思维导图内容高度
   *   - viewportWidth  可视区域宽度
   *   - viewportHeight 可视区域高度
   *
   * 居中：使内容中心与可视区域中心重合（scale=1.0 下）：
   *   translateX = (viewportWidth  - contentWidth)  / 2
   *   translateY = (viewportHeight - contentHeight) / 2
   * 此时 内容中心(contentWidth/2) + translateX = viewportWidth/2，即可视区域中心。
   *
   * @param {Bounds} bounds
   * @returns {ViewportState} 居中且 scale=1.0 的新状态
   */
  function reset(bounds) {
    var b = bounds || {};
    var contentWidth = b.contentWidth || 0;
    var contentHeight = b.contentHeight || 0;
    var viewportWidth = b.viewportWidth || 0;
    var viewportHeight = b.viewportHeight || 0;
    return {
      scale: DEFAULT_SCALE,
      translateX: (viewportWidth - contentWidth) / 2,
      translateY: (viewportHeight - contentHeight) / 2,
    };
  }

  /**
   * 构造初始视口状态：scale=1.0，无平移。
   * @returns {ViewportState}
   */
  function initialViewport() {
    return { scale: DEFAULT_SCALE, translateX: 0, translateY: 0 };
  }

  // ---------------------------------------------------------------------------
  // 双模式暴露
  // ---------------------------------------------------------------------------
  var viewport = {
    MIN_SCALE: MIN_SCALE,
    MAX_SCALE: MAX_SCALE,
    ZOOM_STEP: ZOOM_STEP,
    DEFAULT_SCALE: DEFAULT_SCALE,
    clampScale: clampScale,
    zoomIn: zoomIn,
    zoomOut: zoomOut,
    pan: pan,
    reset: reset,
    initialViewport: initialViewport,
  };

  // 运行时：挂载到全局 GigViz 命名空间（经典脚本，file:// 兼容）
  global.GigViz = global.GigViz || {};
  global.GigViz.viewport = viewport;

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本下 module 未定义将跳过
  if (typeof module !== "undefined" && module.exports) {
    module.exports = viewport;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
