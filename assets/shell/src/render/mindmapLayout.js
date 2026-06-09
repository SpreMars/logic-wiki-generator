// src/render/mindmapLayout.js
//
// 思维导图布局纯函数（渲染层）。
//
// 职责：将一棵思维导图树（MindMapNode）映射为可供 SVG 渲染层消费的
// 平面坐标结构 {nodes:[{id,x,y}], edges:[{from,to}]}。
//
// 约束（对应 Property 2 / Requirements 4.3）：
//   1. 输出的节点集合与树中节点一一对应（每个树节点恰好产出一个 {id,x,y}）。
//   2. 边数 = 节点数 − 1：为每个「非根节点」生成且仅生成一条指向其父节点的边。
//   3. 边的语义为「子节点 → 父节点」的归属关系：
//        edge.from = 子节点 id（child id）
//        edge.to   = 父节点 id（parent id）
//
// 特性：纯函数，无副作用（不修改入参、不读写外部状态），相同输入恒定产出相同输出。
//
// 布局策略：层级树布局——按 depth 分层（root 为第 0 层，y 随深度递增），
// 同一层内的节点沿水平方向均匀分布。坐标仅用于渲染呈现，不影响上述结构约束。
//
// 运行时 / 测试双形态（与 registry.js、mindmap.js 一致的「双模式暴露」范式）：
//   - 运行时（浏览器，含 file://）：本文件以「经典脚本」被 index.html 通过 <script src> 引入。
//     经典脚本不能包含顶层 ESM `import` / `export`（否则在 file:// 下整页解析失败、脚本不执行、
//     GigViz.mindmapLayout 变为 undefined，思维导图失效），故此处以 IIFE 包裹全部实现，
//     仅将对象挂载到全局命名空间 `GigViz.mindmapLayout`。
//   - 测试（Vitest + jsdom）：测试以「副作用导入」加载本文件——`import "../src/render/mindmapLayout.js"`——
//     IIFE 运行后即可通过 `globalThis.GigViz.mindmapLayout` 访问 layoutTree；同时提供
//     CommonJS `module.exports` 互操作（Node/CJS 环境）。
(function (global) {
  "use strict";

  /** 相邻层级之间的垂直间距（逻辑像素）。 */
  var LEVEL_HEIGHT = 120;

  /** 单层水平分布所占的逻辑宽度（逻辑像素）。 */
  var LEVEL_WIDTH = 960;

  /**
   * @typedef {Object} MindMapNode
   * @property {string}        id        节点唯一标识（同一思维导图内唯一）
   * @property {string}        [label]   节点标签（布局不依赖）
   * @property {MindMapNode[]} [children] 子节点（叶子为 [] 或缺省）
   */

  /**
   * @typedef {Object} LayoutNode
   * @property {string} id 节点 id
   * @property {number} x  水平坐标（逻辑像素）
   * @property {number} y  垂直坐标（逻辑像素）
   */

  /**
   * @typedef {Object} LayoutEdge
   * @property {string} from 子节点 id
   * @property {string} to   父节点 id
   */

  /**
   * @typedef {Object} LayoutResult
   * @property {LayoutNode[]} nodes
   * @property {LayoutEdge[]} edges
   */

  /**
   * 将思维导图树映射为 {nodes, edges}。
   *
   * @param {MindMapNode|null|undefined} root 思维导图根节点
   * @returns {LayoutResult} 节点坐标列表与父连线列表
   */
  function layoutTree(root) {
    /** @type {LayoutNode[]} */
    var nodes = [];
    /** @type {LayoutEdge[]} */
    var edges = [];

    if (root === null || root === undefined) {
      return { nodes: nodes, edges: edges };
    }

    // 第一步：DFS 预序遍历，按 depth 分层收集节点，并为每个非根节点记录父连线。
    // 预序 + 固定的子节点顺序保证遍历结果（从而坐标）确定。
    /** @type {MindMapNode[][]} */
    var levels = [];

    var visit = function (node, depth, parentId) {
      if (levels[depth] === undefined) {
        levels[depth] = [];
      }
      levels[depth].push(node);

      // 为每个非根节点生成一条指向父节点的边：from=子节点 id，to=父节点 id。
      if (parentId !== null) {
        edges.push({ from: node.id, to: parentId });
      }

      var children = Array.isArray(node.children) ? node.children : [];
      for (var i = 0; i < children.length; i++) {
        visit(children[i], depth + 1, node.id);
      }
    };
    visit(root, 0, null);

    // 第二步：计算坐标。y 由所属层级决定；x 在同层内均匀分布。
    // 使用 (i + 1) / (count + 1) 的均匀切分，避免节点落在容器最左/最右边界。
    for (var depth = 0; depth < levels.length; depth++) {
      var levelNodes = levels[depth];
      var count = levelNodes.length;
      var y = depth * LEVEL_HEIGHT;
      for (var i = 0; i < count; i++) {
        var x = ((i + 1) / (count + 1)) * LEVEL_WIDTH;
        nodes.push({ id: levelNodes[i].id, x: x, y: y });
      }
    }

    return { nodes: nodes, edges: edges };
  }

  // ---------------------------------------------------------------------------
  // 双模式暴露
  // ---------------------------------------------------------------------------
  var mindmapLayout = { layoutTree: layoutTree };

  // 运行时：挂载到全局 GigViz 命名空间（经典脚本，file:// 兼容）
  global.GigViz = global.GigViz || {};
  global.GigViz.mindmapLayout = mindmapLayout;

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本下 module 未定义将跳过
  if (typeof module !== "undefined" && module.exports) {
    module.exports = mindmapLayout;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
