/*
 * timelineSort.js —— 变更记录时间线排序纯函数（src/views/timelineSort.js）
 * 任务 10.1 / 设计「Data Models: ChangeEntry」「Correctness Properties: Property 5」
 *
 * 职责：
 *   提供 moduleDetailView（任务 10.3）渲染「变更记录时间线」时所用的排序纯函数。
 *   将一组变更记录（ChangeEntry[]）按 `date` 严格倒序（最新在前）排列。
 *
 * ChangeEntry 形如（设计「Data Models · 2. 变更记录 Schema」）：
 *   {
 *     date:        string  // ISO 8601 日期，如 "2026-06-02"，用于倒序排序
 *     title:       string  // 变更标题
 *     description: string  // 变更描述
 *     type?:       string  // 变更类型，如 "新增" | "修复" | "重构"
 *   }
 *
 * 正确性约束（Property 5 / 需求 7.5）——对任意 ChangeEntry[]：
 *   1. 倒序：输出按 `date` 严格倒序（最新在前）。
 *   2. 排列：输出是输入的一个排列（条目不增不减，逐一对应同一引用）。
 *   3. 幂等：对已排序输入再次排序，结果不变（sort(sort(x)) === sort(x)）。
 *   4. 不修改入参：返回新数组，原数组顺序与各条目对象均不被改动。
 *
 * 实现要点（稳定排序保证「排列」与「幂等」）：
 *   采用 decorate-sort-undecorate：先为每个条目附带其原始下标，排序时以
 *   `date` 倒序为主、原始下标升序为「平手裂局」（tie-break）。这使得 date 相同
 *   的条目保持其原有相对顺序（稳定），从而：
 *     - 不依赖 JS 引擎 Array.prototype.sort 的稳定性即可保证稳定；
 *     - 对已排序输入，相同 date 组已按下标升序排列，再次排序得到同一不动点（幂等）。
 *   日期比较直接使用字符串比较——ISO 8601 的 "YYYY-MM-DD" 形式按字典序比较即等价于
 *   按时间先后比较，无需构造 Date 对象。
 *
 * 运行时 / 测试双形态（与 errorView.js / registry.js / dataLoader.js 一致）：
 *   - 运行时（浏览器，含 file://）：本文件以「经典脚本」被 index.html 通过 <script src>
 *     引入，执行下方 IIFE 后挂载到全局命名空间 `GigViz.timelineSort`。经典脚本不能包含
 *     顶层 ESM `export`（否则在 file:// 下整页解析失败），故此处不使用 ES `export`。
 *   - 测试（Vitest + jsdom）：以副作用导入加载本文件后通过 `globalThis.GigViz.timelineSort`
 *     访问被测逻辑；同时提供 CommonJS module.exports 互操作。
 */
(function (global) {
  "use strict";

  const GigViz = (global.GigViz = global.GigViz || {});

  /**
   * 将条目的 date 安全地取为可比较的字符串；缺失或非字符串按空串处理，
   * 使空串排在所有合法日期之后（倒序时落在末尾），保证纯函数对任意输入不抛异常。
   * @param {*} entry
   * @returns {string}
   */
  function dateKey(entry) {
    return entry && typeof entry.date === "string" ? entry.date : "";
  }

  /**
   * 按 `date` 严格倒序（最新在前）对变更记录排序。
   *
   * 稳定排序：date 相同的条目保持其在输入中的相对顺序。
   * 返回输入的一个排列（新数组，条目引用不变），不修改入参。
   *
   * @param {Array<object>} entries 变更记录数组（ChangeEntry[]）
   * @returns {Array<object>} 按 date 倒序排列的新数组；非数组输入返回空数组
   */
  function sortChangelog(entries) {
    if (!Array.isArray(entries)) {
      return [];
    }

    // decorate：附带原始下标，作为稳定排序的 tie-break。
    const decorated = entries.map(function (entry, index) {
      return { entry: entry, index: index };
    });

    decorated.sort(function (a, b) {
      const da = dateKey(a.entry);
      const db = dateKey(b.entry);
      // 倒序：较新的 date（字典序更大）排在前。
      if (da < db) return 1;
      if (da > db) return -1;
      // date 相同：按原始下标升序，保持相对顺序（稳定）。
      return a.index - b.index;
    });

    // undecorate：仅取回原始条目引用，得到输入的一个排列。
    return decorated.map(function (d) {
      return d.entry;
    });
  }

  const timelineSort = {
    sortChangelog: sortChangelog,
  };

  // 运行时：挂载到全局 GigViz 命名空间（经典脚本，file:// 兼容）。
  GigViz.timelineSort = timelineSort;

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本下 module 未定义将跳过。
  if (typeof module !== "undefined" && module.exports) {
    module.exports = timelineSort;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
