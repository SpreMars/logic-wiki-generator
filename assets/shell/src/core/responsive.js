/*
 * responsive.js — 响应式断点选择与布局切换（核心层）
 *
 * 运行时 / 测试双形态（与 registry.js、router.js、schema.js 一致的「双模式暴露」范式）：
 *   - 运行时（浏览器，含 file://）：本文件以「经典脚本」被 index.html 通过 <script src> 引入。
 *     经典脚本不能包含顶层 ESM `import` / `export`（否则在 file:// 下整页解析失败、脚本不执行、
 *     GigViz.responsive 变为 undefined），故此处以 IIFE 包裹全部实现，仅将对象挂载到全局命名空间
 *     `GigViz.responsive`，供 app.js 调用。
 *   - 测试（Vitest + jsdom）：测试以「副作用导入」加载本文件——`import "../src/core/responsive.js"`——
 *     IIFE 运行后即可通过 `globalThis.GigViz.responsive` 访问纯函数 selectLayout；同时提供
 *     CommonJS `module.exports` 互操作（Node/CJS 环境）。
 *
 * 断点定义（需求 11.1 / 11.2 / 11.3 / 11.4）：
 *   width < 768            → 'mobile'  （移动端视口）
 *   768 <= width < 1024    → 'medium'  （中间视口）
 *   width >= 1024          → 'desktop' （桌面端视口）
 */
(function (global) {
  "use strict";

  /**
   * 纯函数：根据视口宽度选择布局档位。
   *
   * 对任意宽度全覆盖、无重叠、返回值稳定（'mobile' | 'medium' | 'desktop'）。
   * 比较顺序由大到小，使非数值/负值/NaN 等异常输入安全归入 'mobile'，
   * 不抛异常（NaN 的所有 `>=` 比较均为 false，故落入末档）。
   *
   * @param {number} width 视口宽度（像素）
   * @returns {'mobile'|'medium'|'desktop'}
   */
  function selectLayout(width) {
    if (width >= 1024) return "desktop";
    if (width >= 768) return "medium";
    return "mobile";
  }

  /** 三档布局对应的根元素 class（供 JS 侧布局逻辑与可选 CSS 钩子使用）。 */
  var LAYOUT_CLASSES = {
    mobile: "layout-mobile",
    medium: "layout-medium",
    desktop: "layout-desktop",
  };

  /**
   * 将当前宽度对应的布局档位同步到根元素：
   *   1) 写入 `data-layout` 属性（既有行为，供既有消费者读取）；
   *   2) 切换 `layout-mobile` / `layout-medium` / `layout-desktop` class
   *      （跨断点时移除旧档 class、加上新档 class），便于 JS 侧布局逻辑与可选 CSS 钩子定位当前档位。
   * 仅在档位发生变化时写入，避免无谓的 DOM 变更。视觉适配以 styles/responsive.css 的
   * @media 媒体查询为主，本同步使「跨断点切换」可被观测与驱动（需求 11.4）。
   *
   * @param {number} width 视口宽度（像素）
   * @param {HTMLElement} [root] 承载布局标识的根元素，默认 <html>
   * @returns {'mobile'|'medium'|'desktop'} 当前布局档位
   */
  function applyLayout(width, root) {
    var layout = selectLayout(width);
    var el =
      root ||
      (typeof document !== "undefined" ? document.documentElement : null);
    if (el && el.getAttribute("data-layout") !== layout) {
      el.setAttribute("data-layout", layout);
      if (el.classList && typeof el.classList.remove === "function") {
        el.classList.remove(
          LAYOUT_CLASSES.mobile,
          LAYOUT_CLASSES.medium,
          LAYOUT_CLASSES.desktop
        );
        el.classList.add(LAYOUT_CLASSES[layout]);
      }
    }
    return layout;
  }

  /**
   * 监听 window.resize，在跨越断点（768 / 1024）时切换布局。
   * 立即应用一次当前布局，并返回用于解除监听的函数。
   *
   * @param {HTMLElement} [root] 承载 data-layout 的根元素，默认 <html>
   * @returns {() => void} 解除监听的函数
   */
  function watchResize(root) {
    if (typeof window === "undefined") {
      return function noop() {};
    }
    var readWidth = function () {
      return window.innerWidth;
    };
    applyLayout(readWidth(), root);
    var handler = function () {
      applyLayout(readWidth(), root);
    };
    window.addEventListener("resize", handler);
    return function unwatch() {
      window.removeEventListener("resize", handler);
    };
  }

  // ---------------------------------------------------------------------------
  // 双模式暴露
  // ---------------------------------------------------------------------------
  var responsive = {
    selectLayout: selectLayout,
    applyLayout: applyLayout,
    watchResize: watchResize,
    // start：运行时入口别名（绑定 resize + 设置初始布局 class），语义同 watchResize。
    // app.js 当前调用 watchResize；此别名供「GigViz.responsive.start()」调用方式使用。
    start: watchResize,
  };

  // 运行时：挂载到全局 GigViz 命名空间（经典脚本，file:// 兼容）
  global.GigViz = global.GigViz || {};
  global.GigViz.responsive = responsive;

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本下 module 未定义将跳过
  if (typeof module !== "undefined" && module.exports) {
    module.exports = responsive;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
