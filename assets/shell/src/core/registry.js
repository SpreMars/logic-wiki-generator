/*
 * Registry —— 图数据注册表（src/core/registry.js）
 * 任务 2.1 / 设计「Components and Interfaces: Registry」、「Data Models」、Property 3/4
 *
 * 职责（知识图谱 + wiki 重构版）：
 *   - 作为数据文件的「自注册入口」。data/graph/ 下的自注册数据文件以经典脚本形式被动态注入，
 *     节点文件调用全局 `GigViz.registerNode(...)` 注册单个节点；边文件调用 `GigViz.registerEdges([...])`
 *     注册一批边（而非依赖 fetch 读取，从而兼容 file:// 协议，见 design.md「数据加载策略」）。
 *   - 提供 getNodes / getNode(id) / getEdges / getNeighbors(id) / getProjects / getModuleErrors 等读取入口供视图使用。
 *   - 保证各节点切片相互独立：以 id 为键存储，单个节点缺失或注册失败不影响其余节点读取（需求 2.2、12.3）。
 *   - 边采用「先暂存、读取时按当前注册表对账过滤」策略：`getEdges()` 返回前依据当前节点集合丢弃悬挂边、
 *     自环边与非法 type 边并记录错误，使最终对账结果与节点/边加载顺序无关（需求 12.2、12.4，Property 3）。
 *   - getModuleErrors() 记录注册/校验/对账失败的数据项，供视图展示「不可用」。
 *
 * 运行时 / 测试双形态（沿用 router.js 的双模式暴露范式）：
 *   - 运行时（浏览器，含 file://）：本文件以「经典脚本」被 index.html 通过 <script src> 引入，
 *     执行下方 IIFE 后将对象挂载到全局命名空间 `GigViz`（如 GigViz.Registry、GigViz.registerNode）。
 *     经典脚本不能包含静态 `export` 语句（否则在 file:// 下整页解析失败），故此处不使用 ES `export`。
 *   - 测试（Vitest + jsdom）：测试以「副作用导入」加载本文件——`import "../src/core/registry.js"`——
 *     IIFE 运行后即可通过 `globalThis.GigViz.Registry` 访问被测逻辑；同时提供 CommonJS `module.exports` 互操作。
 */
(function (global) {
  "use strict";

  // 确保全局命名空间存在（多个运行时模块共享同一个 GigViz 对象）
  const GigViz = (global.GigViz = global.GigViz || {});

  /** 五类合法关系边类型（design.md「Data Models: 边」/ 需求 5.1、12.2）。 */
  const VALID_EDGE_TYPES = ["call", "flow", "fe-be", "data", "module"];
  const VALID_EDGE_TYPE_SET = new Set(VALID_EDGE_TYPES);

  // —— 内部状态（节点以 id 为键，保证切片相互独立、互不影响）——
  /** @type {Map<string, object>} 节点：id -> GraphNode（Map 保留插入顺序，即注册顺序） */
  const nodes = new Map();
  /** @type {object[]} 暂存的边（按 registerEdges 调用追加；读取时再对账过滤） */
  const pendingEdges = [];
  /** @type {Array<{moduleId: string, reason: string}>} 注册/校验/对账失败记录 */
  const moduleErrors = [];
  /** @type {Set<string>} 已上报的「被丢弃边」签名，避免多次 getEdges() 重复记录同一条无效边 */
  const reportedBadEdges = new Set();

  /**
   * 判断是否为「非空字符串」标识。
   * @param {*} value
   * @returns {boolean}
   */
  function isNonEmptyString(value) {
    return typeof value === "string" && value.length > 0;
  }

  /**
   * 记录某数据项的注册/校验/对账失败原因，供视图展示「数据不可用」。
   * @param {string} moduleId 失败数据项标识（无法解析时用占位标识）
   * @param {string} reason 失败原因描述
   */
  function recordModuleError(moduleId, reason) {
    moduleErrors.push({
      moduleId: isNonEmptyString(moduleId) ? moduleId : "(unknown)",
      reason: isNonEmptyString(reason) ? reason : "未知原因",
    });
  }

  /**
   * 数据文件自注册入口：注册一个图谱节点。
   * 以 `id` 为键存储；缺少合法 `id`、或 `id` 与已注册节点重复时跳过并记录错误，不影响其余节点。
   * @param {object} node GraphNode
   * @returns {boolean} 是否成功注册
   */
  function registerNode(node) {
    if (!node || typeof node !== "object" || !isNonEmptyString(node.id)) {
      const fallbackId = node && node.id;
      recordModuleError(fallbackId, "节点数据缺少合法的 id，已跳过注册");
      return false;
    }
    if (nodes.has(node.id)) {
      recordModuleError(node.id, "节点 id 与已注册节点重复，已跳过注册");
      return false;
    }
    nodes.set(node.id, node);
    return true;
  }

  /**
   * 数据文件自注册入口：暂存一批边（追加到内部 pending 边列表）。
   * 非数组入参跳过并记录错误，不影响其余边。边的对账过滤延迟到 getEdges() 读取时进行
   * （因节点与边加载顺序不定，读取时按当前注册表过滤可保证对账与加载顺序无关）。
   * @param {object[]} edgeArray GraphEdge[]
   * @returns {boolean} 是否成功暂存
   */
  function registerEdges(edgeArray) {
    if (!Array.isArray(edgeArray)) {
      recordModuleError("(edges)", "registerEdges 入参不是数组，已跳过");
      return false;
    }
    for (let i = 0; i < edgeArray.length; i++) {
      pendingEdges.push(edgeArray[i]);
    }
    return true;
  }

  /**
   * 数据文件自注册入口：为「已注册节点」补充/合并附加字段（如 flowDiagram 业务流程图、
   * errorCodes 错误码清单）。用于把「详情增强数据」与基础节点数据分文件维护——基础节点文件
   * 先加载注册，增强文件后加载并按 id 合并，避免改动体量庞大的基础节点文件（需求 12.3）。
   *
   * 合并策略：浅合并 patch 的自有可枚举属性到目标节点（patch 同名字段覆盖）。
   * 目标节点不存在或入参非法时跳过并记录错误，不影响其余数据（故障隔离）。
   * @param {string} id 目标节点 id（须已注册）
   * @param {object} patch 待合并的附加字段
   * @returns {boolean} 是否成功合并
   */
  function augmentNode(id, patch) {
    if (!isNonEmptyString(id) || !nodes.has(id)) {
      recordModuleError(id, "augmentNode：目标节点不存在或 id 非法，已跳过");
      return false;
    }
    if (!patch || typeof patch !== "object") {
      recordModuleError(id, "augmentNode：patch 非对象，已跳过");
      return false;
    }
    const node = nodes.get(id);
    for (const key in patch) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) {
        node[key] = patch[key];
      }
    }
    return true;
  }

  /**
   * 返回全部已注册节点（按注册顺序），每次调用返回新数组以免外部修改内部存储。
   * @returns {object[]} GraphNode[]
   */
  function getNodes() {
    return Array.from(nodes.values());
  }

  /**
   * 按 id 读取单个节点；不存在时返回 null（单节点缺失不影响其余读取）。
   * @param {string} id
   * @returns {object|null} GraphNode | null
   */
  function getNode(id) {
    if (!isNonEmptyString(id) || !nodes.has(id)) {
      return null;
    }
    return nodes.get(id);
  }

  /** 为一条边构造去重签名（用于避免重复记录被丢弃边）。 */
  function edgeSignature(edge) {
    const source = edge && typeof edge.source === "string" ? edge.source : String(edge && edge.source);
    const target = edge && typeof edge.target === "string" ? edge.target : String(edge && edge.target);
    const type = edge && typeof edge.type === "string" ? edge.type : String(edge && edge.type);
    return source + "\u0000" + target + "\u0000" + type;
  }

  /**
   * 对一条边进行对账判定，返回被丢弃的原因；若边有效则返回 null。
   * 判定顺序：结构合法性 → 非法 type → 自环 → 悬挂引用。
   * @param {object} edge
   * @returns {string|null} 丢弃原因，或 null（有效）
   */
  function edgeRejectReason(edge) {
    if (!edge || typeof edge !== "object") {
      return "边数据非对象，已丢弃";
    }
    if (!isNonEmptyString(edge.source) || !isNonEmptyString(edge.target)) {
      return "边的 source/target 缺失或非字符串，已丢弃";
    }
    if (!VALID_EDGE_TYPE_SET.has(edge.type)) {
      return "非法关系类型（须为 call/flow/fe-be/data/module 之一），已丢弃";
    }
    if (edge.source === edge.target) {
      return "自环边（source 与 target 相同），已丢弃";
    }
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) {
      return "悬挂引用（source 或 target 指向未注册节点），已丢弃";
    }
    return null;
  }

  /**
   * 返回全部已接纳的边——读取时依据当前节点集合对账过滤（需求 12.2、12.4，Property 3）。
   * 仅保留：source 与 target 均为已注册节点、type 为五类之一、source !== target（非自环）的边。
   * 被丢弃的边调用 recordModuleError 记录原因；为避免多次调用重复记录，按边签名去重上报。
   * 保证最终对账结果与节点/边加载顺序无关（每次调用按当前注册表重新过滤）。
   * @returns {object[]} GraphEdge[]（原边对象引用，按暂存顺序）
   */
  function getEdges() {
    const accepted = [];
    for (let i = 0; i < pendingEdges.length; i++) {
      const edge = pendingEdges[i];
      const reason = edgeRejectReason(edge);
      if (reason === null) {
        accepted.push(edge);
      } else {
        const sig = edgeSignature(edge);
        if (!reportedBadEdges.has(sig)) {
          reportedBadEdges.add(sig);
          recordModuleError(sig.replace(/\u0000/g, " "), reason);
        }
      }
    }
    return accepted;
  }

  /**
   * 返回节点 id 的邻居边分组（供词条关联区，需求 7.1，Property 4）。
   * 基于对账后的边集合：incoming 为 target===id 的边、outgoing 为 source===id 的边。
   * 因对账已剔除自环，二者并集恰为与 id 关联的全部已接纳边（不重不漏）。
   * @param {string} id
   * @returns {{ incoming: object[], outgoing: object[] }}
   */
  function getNeighbors(id) {
    const incoming = [];
    const outgoing = [];
    if (!isNonEmptyString(id)) {
      return { incoming, outgoing };
    }
    const edges = getEdges();
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i];
      if (edge.target === id) {
        incoming.push(edge);
      }
      if (edge.source === id) {
        outgoing.push(edge);
      }
    }
    return { incoming, outgoing };
  }

  /**
   * 返回去重的项目 id 列表（来自已注册节点的 project 字段，按首次出现顺序，供项目团）。
   * @returns {string[]}
   */
  function getProjects() {
    const seen = new Set();
    const projects = [];
    for (const node of nodes.values()) {
      const project = node && node.project;
      if (isNonEmptyString(project) && !seen.has(project)) {
        seen.add(project);
        projects.push(project);
      }
    }
    return projects;
  }

  /**
   * 返回注册/校验/对账失败记录列表（每次调用返回新数组的浅拷贝）。
   * @returns {Array<{moduleId: string, reason: string}>}
   */
  function getModuleErrors() {
    return moduleErrors.map((e) => ({ moduleId: e.moduleId, reason: e.reason }));
  }

  /**
   * 清空注册表全部状态（节点、pending 边、错误、去重集合）。主要用于测试隔离；运行时不调用。
   */
  function reset() {
    nodes.clear();
    pendingEdges.length = 0;
    moduleErrors.length = 0;
    reportedBadEdges.clear();
  }

  const Registry = {
    registerNode,
    registerEdges,
    augmentNode,
    getNodes,
    getNode,
    getEdges,
    getNeighbors,
    getProjects,
    getModuleErrors,
    recordModuleError,
    reset,
  };

  // 挂载到全局命名空间：
  //   - GigViz.Registry：视图层 / 加载器读取数据的统一入口
  //   - GigViz.registerNode / GigViz.registerEdges：数据文件自注册入口（供 data/graph/*.js 调用）
  GigViz.Registry = Registry;
  GigViz.registerNode = registerNode;
  GigViz.registerEdges = registerEdges;
  GigViz.augmentNode = augmentNode;

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本下 module 未定义将跳过
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Registry;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
