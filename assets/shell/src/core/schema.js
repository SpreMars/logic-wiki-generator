/**
 * Schema 校验器（核心层 · src/core/schema.js）—— 任务 3.1（知识图谱重构版）。
 *
 * 职责：对独立数据文件提供的图数据做结构与格式校验，返回 {valid, errors}。
 * 校验通过的数据方可进入注册表（Registry）并被视图展示；校验不通过的数据
 * 由数据加载器（Data_Loader）跳过并记录失败原因（需求 12.4）。
 *
 * 对外函数（GigViz.Schema 与 module.exports）：
 *   - validateNode(node)          校验图节点必需字段与取值（含 kind==='page' 的前端页面字段）
 *   - validateEdge(edge)          校验单边字段与 type/direction；不校验引用存在性（交给 validateGraph）
 *   - validateGraph(nodes, edges) 整图校验：id 全局唯一、边两端指向已接纳节点、type 合法、无自环
 *   - validateMindMap(root)       校验思维导图树结构约束（Property 5 验证目标，保留）
 *   - validateGsalaryModule(data) / validateFrontendProject(data)
 *                                 旧版数据切片校验（保留：当前 dataLoader 及其属性测试仍引用）
 *
 * 特性：全部为无副作用纯函数——不修改入参、不读写外部状态，相同输入恒定产出相同输出。
 *
 * 运行时 / 测试双形态（与 registry.js、router.js 一致的「双模式暴露」范式）：
 *   - 运行时（浏览器，含 file://）：本文件以「经典脚本」被 index.html 通过 <script src>
 *     引入。经典脚本不能包含顶层 ESM `import` / `export`（否则整页解析失败），故此处以
 *     IIFE 包裹全部实现，仅将对象挂载到全局命名空间 `GigViz.Schema`。
 *   - 测试（Vitest + jsdom，package.json `type: module`）：测试以「副作用导入」加载本文件
 *     ——`import "../src/core/schema.js"`——IIFE 运行后即可通过 `globalThis.GigViz.Schema`
 *     访问被测逻辑；同时提供 CommonJS `module.exports` 互操作（Node/CJS 环境）。
 *
 * ---------------------------------------------------------------------------
 * 图数据结构约束（需求 12.1、12.2、12.4 / Property 2）：
 *   节点（GraphNode）：
 *     - id：全局唯一非空字符串（形如 '<project>:<slug>'）
 *     - project：'gigadmin' | 'gigfront' | 'gigh5' | 'gsalary' 之一
 *     - kind：'feature' | 'page' 之一
 *     - name / summary / status：非空字符串
 *     - description?（字符串）、codeRefs?（字符串数组）、mindMap?（过 validateMindMap）、
 *       changelog?（数组，逐条 date/title/description）
 *     - kind==='page' 专属：pageType（二选一）、formFields、errorHandling、permissionMatrix
 *   边（GraphEdge）：
 *     - source / target：非空字符串
 *     - type：'call' | 'flow' | 'fe-be' | 'data' | 'module' 之一
 *     - direction：'directed' | 'undirected' 之一
 *   整图：节点 id 全局唯一；每条被接纳边的 source/target 均为已接纳节点；无自环。
 *
 * 思维导图结构约束（需求 6.3 / Property 5）：
 *   1. 最大层级深度 ≤ 5（根节点为第 1 层）
 *   2. 单份思维导图节点总数 ≤ 200
 *   3. 节点 id 在该图内唯一
 *   4. 每个非根节点恰有一个父节点
 * ---------------------------------------------------------------------------
 *
 * @typedef {Object} ValidationResult
 * @property {boolean}  valid  是否通过校验
 * @property {string[]} errors 失败原因列表（valid=true 时为空数组）
 *
 * @typedef {Object} GraphValidationResult
 * @property {boolean}  valid           是否所有输入节点与边均被接纳（无任何排除）
 * @property {string[]} errors          全部排除原因
 * @property {string[]} acceptedNodeIds 合法且 id 唯一的节点 id 列表
 * @property {object[]} acceptedEdges   合法且两端指向已接纳节点、非自环的边
 */
(function (global) {
  "use strict";

  /** 思维导图最大允许层级深度（根节点为第 1 层）。 */
  var MAX_MINDMAP_DEPTH = 5;

  /** 单份思维导图允许的最大节点总数。 */
  var MAX_MINDMAP_NODES = 200;

  /** 前端页面森林允许的最大层级深度（首页—二级—三级）。旧版 validateFrontendProject 使用。 */
  var MAX_FRONTEND_DEPTH = 3;

  /** 合法的页面类型取值（需求 6.5）。 */
  var PAGE_TYPES = ["展示型页面", "表单型页面"];

  /** 合法的前端项目 id（旧版 validateFrontendProject 使用）。 */
  var FRONTEND_PROJECT_IDS = ["gigadmin", "gigfront", "gigh5"];

  /** 合法的图节点所属项目（设计 GraphNode.project）。 */
  var NODE_PROJECTS = ["gigadmin", "gigfront", "gigh5", "gsalary"];

  /** 合法的图节点类型（设计 GraphNode.kind）。 */
  var NODE_KINDS = ["feature", "page"];

  /** 合法的边类型（设计 GraphEdge.type；五类关系）。 */
  var EDGE_TYPES = ["call", "flow", "fe-be", "data", "module"];

  /** 合法的边方向（设计 GraphEdge.direction）。 */
  var EDGE_DIRECTIONS = ["directed", "undirected"];

  /**
   * 判断是否为非空字符串。
   * @param {*} value
   * @returns {boolean}
   */
  function isNonEmptyString(value) {
    return typeof value === "string" && value.length > 0;
  }

  /**
   * 判断是否为「纯对象」（非 null、非数组的 object）。
   * @param {*} value
   * @returns {boolean}
   */
  function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  /**
   * 判断是否为「字符串数组」（数组且每项为字符串；空数组合法）。
   * @param {*} value
   * @returns {boolean}
   */
  function isStringArray(value) {
    if (!Array.isArray(value)) {
      return false;
    }
    for (var i = 0; i < value.length; i += 1) {
      if (typeof value[i] !== "string") {
        return false;
      }
    }
    return true;
  }

  /**
   * 校验思维导图树结构（Property 5 验证目标）。
   *
   * 当且仅当满足以下全部约束时返回 valid：
   *   1. 最大深度 ≤ 5（根为第 1 层）
   *   2. 节点总数 ≤ 200
   *   3. 节点 id 在该图内唯一
   *   4. 每个非根节点恰有一个父节点
   *
   * 实现说明：
   *   - 以对象引用区分「同一份数据中重复 id」（不同对象、相同 id 字符串 → 约束 3 违反）
   *     与「多父节点」（同一对象被多个父节点的 children 引用 → 约束 4 违反）。
   *   - 借助已访问对象集合既检测多父/环引用，又避免环引用导致的无限递归。
   *   - id 缺失或 children 字段格式非法属于无法据以评估上述约束的结构性问题，
   *     视为不通过；合法树（生成器按 MindMapNode 模型构造）不会触发这些分支。
   *
   * @param {*} root 思维导图根节点（MindMapNode）
   * @returns {ValidationResult}
   */
  function validateMindMap(root) {
    var errors = [];

    if (!isPlainObject(root)) {
      errors.push("思维导图缺少有效的根节点");
      return { valid: false, errors: errors };
    }

    /** id -> 拥有该 id 的不同对象引用集合（用于重复 id 检测）。 */
    var idToObjects = new Map();
    /** 已访问过的节点对象引用集合（用于多父/环引用检测与防无限递归）。 */
    var visitedObjects = new Set();
    /** 被多个父节点引用的节点 id 集合。 */
    var multiParentIds = new Set();
    /** 在该图内重复出现的节点 id 集合。 */
    var duplicateIds = new Set();

    var maxDepth = 0;
    var nodeCount = 0;
    var invalidIdFound = false;
    var invalidChildrenFound = false;

    // 迭代式 DFS：避免深树爆栈，并能安全处理环引用。
    var stack = [{ node: root, depth: 1 }];
    while (stack.length > 0) {
      var frame = stack.pop();
      var node = frame.node;
      var depth = frame.depth;

      // children 中混入了非节点对象（null / 原始值 / 数组）：结构非法。
      if (!isPlainObject(node)) {
        invalidChildrenFound = true;
        continue;
      }

      // 同一对象再次被访问 → 该节点拥有多个父节点（或存在环引用）。
      // 不再向下递归，既记录违规又防止无限循环。
      if (visitedObjects.has(node)) {
        multiParentIds.add(isNonEmptyString(node.id) ? node.id : "<未知节点>");
        continue;
      }
      visitedObjects.add(node);
      nodeCount += 1;

      if (depth > maxDepth) {
        maxDepth = depth;
      }

      // id 必须为非空字符串，否则无法评估唯一性约束。
      var id = node.id;
      if (!isNonEmptyString(id)) {
        invalidIdFound = true;
      } else {
        if (!idToObjects.has(id)) {
          idToObjects.set(id, new Set());
        }
        idToObjects.get(id).add(node);
      }

      // children：缺省/为 null 视为叶子；非数组视为结构非法。
      var children = node.children;
      if (children === undefined || children === null) {
        // 叶子节点，无需展开。
      } else if (!Array.isArray(children)) {
        invalidChildrenFound = true;
      } else {
        for (var i = 0; i < children.length; i += 1) {
          stack.push({ node: children[i], depth: depth + 1 });
        }
      }
    }

    // 重复 id：同一 id 被多个不同对象使用。
    idToObjects.forEach(function (objects, id) {
      if (objects.size > 1) {
        duplicateIds.add(id);
      }
    });

    if (invalidIdFound) {
      errors.push("存在缺少有效 id（非空字符串）的节点");
    }
    if (invalidChildrenFound) {
      errors.push("存在 children 字段格式非法的节点");
    }
    if (duplicateIds.size > 0) {
      errors.push("节点 id 在图内不唯一：" + Array.from(duplicateIds).join(", "));
    }
    if (multiParentIds.size > 0) {
      errors.push(
        "存在拥有多个父节点的节点：" + Array.from(multiParentIds).join(", ")
      );
    }
    if (maxDepth > MAX_MINDMAP_DEPTH) {
      errors.push("思维导图最大深度 " + maxDepth + " 超过上限 " + MAX_MINDMAP_DEPTH);
    }
    if (nodeCount > MAX_MINDMAP_NODES) {
      errors.push(
        "思维导图节点总数 " + nodeCount + " 超过上限 " + MAX_MINDMAP_NODES
      );
    }

    return { valid: errors.length === 0, errors: errors };
  }

  /**
   * 校验单个表单字段（设计 FormField）。
   * @param {*} field
   * @param {string} pathLabel 用于错误信息的定位标签
   * @returns {string[]} 错误原因（无错误为空数组）
   */
  function validateFormField(field, pathLabel) {
    var errors = [];
    if (!isPlainObject(field)) {
      errors.push(pathLabel + " 必须为对象");
      return errors;
    }
    if (!isNonEmptyString(field.name)) {
      errors.push(pathLabel + " 缺少必需字段 name");
    }
    if (typeof field.constraints !== "string") {
      errors.push(pathLabel + " 缺少必需字段 constraints（输入限制）");
    }
    if (typeof field.format !== "string") {
      errors.push(pathLabel + " 缺少必需字段 format（格式要求）");
    }
    // defaultValue：必须为字符串或 null（null 表示无默认值，需求 6.5）。
    if (!(field.defaultValue === null || typeof field.defaultValue === "string")) {
      errors.push(pathLabel + " 字段 defaultValue 必须为字符串或 null");
    }
    return errors;
  }

  /**
   * 校验权限矩阵结构（设计 PermissionMatrix）。
   * @param {*} matrix
   * @param {string} pathLabel
   * @returns {string[]}
   */
  function validatePermissionMatrix(matrix, pathLabel) {
    var errors = [];
    if (!isPlainObject(matrix)) {
      errors.push(pathLabel + " permissionMatrix 必须为对象");
      return errors;
    }
    if (!Array.isArray(matrix.roles)) {
      errors.push(pathLabel + " permissionMatrix.roles 必须为数组");
    }
    if (!Array.isArray(matrix.operations)) {
      errors.push(pathLabel + " permissionMatrix.operations 必须为数组");
    }
    if (!isPlainObject(matrix.cells)) {
      errors.push(pathLabel + " permissionMatrix.cells 必须为对象");
    }
    return errors;
  }

  /**
   * 校验前端页面专属字段（pageType / formFields / errorHandling / permissionMatrix）。
   *
   * 从旧 validatePageNode 抽出的可复用内部函数：与「层级 level/parentId/children」无关，
   * 同时供旧 validatePageNode（前端项目森林校验）与新 validateNode（kind==='page' 节点）调用，
   * 避免前端页面字段校验逻辑重复（需求 6.5、6.6）。
   *
   * 约束：
   *   - pageType：必需，取值「展示型页面」或「表单型页面」二选一。
   *   - formFields：可选；存在则必须为数组，逐项含 name/constraints/format/defaultValue
   *     （defaultValue 为字符串或 null）。
   *   - errorHandling：可选；存在则必须为数组，逐条含 errorType/message/dialogStyle。
   *   - permissionMatrix：可选；存在则含 roles/operations/cells。
   *
   * @param {object} node 页面节点（已确保为纯对象）
   * @param {string} pathLabel 错误信息定位标签
   * @returns {string[]} 错误原因（无错误为空数组）
   */
  function validatePageFields(node, pathLabel) {
    var errors = [];

    // 页面类型约束（需求 6.5）：取值二选一。
    if (PAGE_TYPES.indexOf(node.pageType) === -1) {
      errors.push(
        pathLabel + " 字段 pageType 取值必须为「展示型页面」或「表单型页面」"
      );
    }

    // 表单字段：存在时逐项校验三要素（需求 6.5）。
    if (node.formFields !== undefined && node.formFields !== null) {
      if (!Array.isArray(node.formFields)) {
        errors.push(pathLabel + " 字段 formFields 必须为数组");
      } else {
        node.formFields.forEach(function (field, index) {
          var fieldErrors = validateFormField(
            field,
            pathLabel + ".formFields[" + index + "]"
          );
          for (var k = 0; k < fieldErrors.length; k += 1) {
            errors.push(fieldErrors[k]);
          }
        });
      }
    }

    // 错误处理规则（需求 6.6）：存在时必须为数组，逐条校验关键字段。
    if (node.errorHandling !== undefined && node.errorHandling !== null) {
      if (!Array.isArray(node.errorHandling)) {
        errors.push(pathLabel + " 字段 errorHandling 必须为数组");
      } else {
        node.errorHandling.forEach(function (rule, index) {
          var ruleLabel = pathLabel + ".errorHandling[" + index + "]";
          if (!isPlainObject(rule)) {
            errors.push(ruleLabel + " 必须为对象");
            return;
          }
          if (!isNonEmptyString(rule.errorType)) {
            errors.push(ruleLabel + " 缺少必需字段 errorType");
          }
          if (typeof rule.message !== "string") {
            errors.push(ruleLabel + " 缺少必需字段 message（提示文案）");
          }
          if (typeof rule.dialogStyle !== "string") {
            errors.push(ruleLabel + " 缺少必需字段 dialogStyle（弹窗样式）");
          }
        });
      }
    }

    // 权限矩阵：存在时校验结构（需求 6.6）。
    if (node.permissionMatrix !== undefined && node.permissionMatrix !== null) {
      var matrixErrors = validatePermissionMatrix(node.permissionMatrix, pathLabel);
      for (var m = 0; m < matrixErrors.length; m += 1) {
        errors.push(matrixErrors[m]);
      }
    }

    return errors;
  }

  /**
   * 校验变更记录数组（设计 ChangeEntry：{date, title, description, type?}）。
   * @param {*} changelog
   * @param {string} pathLabel
   * @returns {string[]}
   */
  function validateChangelog(changelog, pathLabel) {
    var errors = [];
    if (!Array.isArray(changelog)) {
      errors.push(pathLabel + " 字段 changelog 必须为数组");
      return errors;
    }
    changelog.forEach(function (entry, index) {
      var label = pathLabel + ".changelog[" + index + "]";
      if (!isPlainObject(entry)) {
        errors.push(label + " 必须为对象");
        return;
      }
      if (!isNonEmptyString(entry.date)) {
        errors.push(label + " 缺少必需字段 date");
      }
      if (!isNonEmptyString(entry.title)) {
        errors.push(label + " 缺少必需字段 title");
      }
      if (typeof entry.description !== "string") {
        errors.push(label + " 缺少必需字段 description");
      }
    });
    return errors;
  }

  /**
   * 校验业务流程图（设计 FlowDiagram：{ steps: FlowStep[] }）。
   * FlowStep：{ id, label, kind?('start'|'process'|'decision'|'end'|'io'), next?(string[]), note? }。
   * 约束：steps 为非空数组；每步含非空 id 与 label；step id 在该流程内唯一；
   *       next（若存在）须为字符串数组且每个目标 id 指向同流程内某步骤。
   * @param {*} flow
   * @param {string} pathLabel
   * @returns {string[]}
   */
  function validateFlowDiagram(flow, pathLabel) {
    var errors = [];
    if (!isPlainObject(flow)) {
      errors.push(pathLabel + " flowDiagram 必须为对象");
      return errors;
    }
    if (!Array.isArray(flow.steps) || flow.steps.length === 0) {
      errors.push(pathLabel + " flowDiagram.steps 必须为非空数组");
      return errors;
    }
    var FLOW_KINDS = ["start", "process", "decision", "io", "end"];
    var idSet = new Set();
    flow.steps.forEach(function (step, index) {
      var label = pathLabel + ".steps[" + index + "]";
      if (!isPlainObject(step)) {
        errors.push(label + " 必须为对象");
        return;
      }
      if (!isNonEmptyString(step.id)) {
        errors.push(label + " 缺少必需字段 id");
      } else if (idSet.has(step.id)) {
        errors.push(label + " 步骤 id 在流程内重复：" + step.id);
      } else {
        idSet.add(step.id);
      }
      if (!isNonEmptyString(step.label)) {
        errors.push(label + " 缺少必需字段 label");
      }
      if (step.kind !== undefined && FLOW_KINDS.indexOf(step.kind) === -1) {
        errors.push(label + " 字段 kind 取值必须为 " + FLOW_KINDS.join(" / ") + " 之一");
      }
      if (step.next !== undefined && step.next !== null && !isStringArray(step.next)) {
        errors.push(label + " 字段 next 必须为字符串数组");
      }
    });
    // next 目标必须指向同流程内步骤。
    flow.steps.forEach(function (step, index) {
      if (isPlainObject(step) && Array.isArray(step.next)) {
        step.next.forEach(function (targetId) {
          if (!idSet.has(targetId)) {
            errors.push(
              pathLabel + ".steps[" + index + "].next 指向不存在的步骤：" + targetId
            );
          }
        });
      }
    });
    return errors;
  }

  /**
   * 校验错误码清单（设计 ErrorCodeEntry[]）。
   * 每条：{ code, message, httpStatus?, scenario? }；code/message 为非空字符串。
   * @param {*} list
   * @param {string} pathLabel
   * @returns {string[]}
   */
  function validateErrorCodes(list, pathLabel) {
    var errors = [];
    if (!Array.isArray(list)) {
      errors.push(pathLabel + " errorCodes 必须为数组");
      return errors;
    }
    list.forEach(function (entry, index) {
      var label = pathLabel + ".errorCodes[" + index + "]";
      if (!isPlainObject(entry)) {
        errors.push(label + " 必须为对象");
        return;
      }
      if (!isNonEmptyString(entry.code)) {
        errors.push(label + " 缺少必需字段 code（非空字符串）");
      }
      if (!isNonEmptyString(entry.message)) {
        errors.push(label + " 缺少必需字段 message（非空字符串）");
      }
      if (entry.httpStatus !== undefined && entry.httpStatus !== null &&
          typeof entry.httpStatus !== "string" && typeof entry.httpStatus !== "number") {
        errors.push(label + " 字段 httpStatus 必须为字符串或数字");
      }
      if (entry.scenario !== undefined && entry.scenario !== null &&
          typeof entry.scenario !== "string") {
        errors.push(label + " 字段 scenario 必须为字符串");
      }
    });
    return errors;
  }

  /**
   * 校验第三方调用接口清单（设计 ExternalApiEntry[]）。
   * 每条：{ provider, api, codeScheme?, errorCodes? }；
   *   provider/api 为非空字符串；codeScheme 可选字符串；
   *   errorCodes 可选，存在则复用 validateErrorCodes 的逐条校验（code/message 必填）。
   * @param {*} list
   * @param {string} pathLabel
   * @returns {string[]}
   */
  function validateExternalApis(list, pathLabel) {
    var errors = [];
    if (!Array.isArray(list)) {
      errors.push(pathLabel + " externalApis 必须为数组");
      return errors;
    }
    list.forEach(function (entry, index) {
      var label = pathLabel + ".externalApis[" + index + "]";
      if (!isPlainObject(entry)) {
        errors.push(label + " 必须为对象");
        return;
      }
      if (!isNonEmptyString(entry.provider)) {
        errors.push(label + " 缺少必需字段 provider（非空字符串）");
      }
      if (!isNonEmptyString(entry.api)) {
        errors.push(label + " 缺少必需字段 api（非空字符串）");
      }
      if (entry.codeScheme !== undefined && entry.codeScheme !== null &&
          typeof entry.codeScheme !== "string") {
        errors.push(label + " 字段 codeScheme 必须为字符串");
      }
      if (entry.errorCodes !== undefined && entry.errorCodes !== null) {
        var ecErrors = validateErrorCodes(entry.errorCodes, label);
        for (var i = 0; i < ecErrors.length; i += 1) {
          errors.push(ecErrors[i]);
        }
      }
    });
    return errors;
  }

  /**
   * 校验单个图节点（设计 GraphNode）。返回 {valid, errors}。
   *
   * 必需字段：id（非空字符串）、project（四值之一）、kind（feature/page）、
   *           name / summary / status（非空字符串）。
   * 可选字段：description（字符串）、codeRefs（字符串数组）、mindMap（过 validateMindMap）、
   *           changelog（数组，逐条 date/title/description）。
   * kind==='page' 时额外复用 validatePageFields 校验前端页面字段
   *   （pageType / formFields / errorHandling / permissionMatrix）。
   *
   * @param {*} node
   * @returns {ValidationResult}
   */
  function validateNode(node) {
    var errors = [];

    if (!isPlainObject(node)) {
      errors.push("节点数据必须为对象");
      return { valid: false, errors: errors };
    }

    if (!isNonEmptyString(node.id)) {
      errors.push("缺少必需字段 id（非空字符串）");
    }
    if (NODE_PROJECTS.indexOf(node.project) === -1) {
      errors.push("字段 project 取值必须为 " + NODE_PROJECTS.join(" / ") + " 之一");
    }
    if (NODE_KINDS.indexOf(node.kind) === -1) {
      errors.push("字段 kind 取值必须为 feature 或 page");
    }
    if (!isNonEmptyString(node.name)) {
      errors.push("缺少必需字段 name（非空字符串）");
    }
    if (!isNonEmptyString(node.summary)) {
      errors.push("缺少必需字段 summary（非空字符串）");
    }
    if (!isNonEmptyString(node.status)) {
      errors.push("缺少必需字段 status（非空字符串）");
    }

    // 可选 description：存在则必须为字符串。
    if (node.description !== undefined && node.description !== null) {
      if (typeof node.description !== "string") {
        errors.push("字段 description 必须为字符串");
      }
    }

    // 可选 codeRefs：存在则必须为字符串数组。
    if (node.codeRefs !== undefined && node.codeRefs !== null) {
      if (!isStringArray(node.codeRefs)) {
        errors.push("字段 codeRefs 必须为字符串数组");
      }
    }

    // 可选 mindMap：存在则必须通过思维导图结构校验。
    if (node.mindMap !== undefined && node.mindMap !== null) {
      var mindMapResult = validateMindMap(node.mindMap);
      if (!mindMapResult.valid) {
        mindMapResult.errors.forEach(function (reason) {
          errors.push("mindMap 校验失败：" + reason);
        });
      }
    }

    // 可选 changelog：存在则逐条校验。
    if (node.changelog !== undefined && node.changelog !== null) {
      var changelogErrors = validateChangelog(node.changelog, "节点");
      for (var c = 0; c < changelogErrors.length; c += 1) {
        errors.push(changelogErrors[c]);
      }
    }

    // 可选 flowDiagram：存在则校验业务流程图结构（任意 kind 节点均可携带）。
    if (node.flowDiagram !== undefined && node.flowDiagram !== null) {
      var flowErrors = validateFlowDiagram(node.flowDiagram, "节点");
      for (var fd = 0; fd < flowErrors.length; fd += 1) {
        errors.push(flowErrors[fd]);
      }
    }

    // 可选 errorCodes：存在则校验错误码清单（任意 kind 节点均可携带）。
    if (node.errorCodes !== undefined && node.errorCodes !== null) {
      var ecErrors = validateErrorCodes(node.errorCodes, "节点");
      for (var ec = 0; ec < ecErrors.length; ec += 1) {
        errors.push(ecErrors[ec]);
      }
    }

    // 可选 externalApis：存在则校验第三方调用接口清单（任意 kind 节点均可携带）。
    if (node.externalApis !== undefined && node.externalApis !== null) {
      var extErrors = validateExternalApis(node.externalApis, "节点");
      for (var ex = 0; ex < extErrors.length; ex += 1) {
        errors.push(extErrors[ex]);
      }
    }

    // kind==='page'：复用前端页面字段校验。
    if (node.kind === "page") {
      var pageErrors = validatePageFields(node, "页面节点");
      for (var p = 0; p < pageErrors.length; p += 1) {
        errors.push(pageErrors[p]);
      }
    }

    return { valid: errors.length === 0, errors: errors };
  }

  /**
   * 校验单条图边字段（设计 GraphEdge）。返回 {valid, errors}。
   *
   * 校验：source / target 非空字符串、type 为五类之一、direction 合法、label 可选字符串。
   * **不**校验引用存在性（source/target 是否指向已注册节点交给 validateGraph）。
   *
   * @param {*} edge
   * @returns {ValidationResult}
   */
  function validateEdge(edge) {
    var errors = [];

    if (!isPlainObject(edge)) {
      errors.push("边数据必须为对象");
      return { valid: false, errors: errors };
    }

    if (!isNonEmptyString(edge.source)) {
      errors.push("缺少必需字段 source（非空字符串）");
    }
    if (!isNonEmptyString(edge.target)) {
      errors.push("缺少必需字段 target（非空字符串）");
    }
    if (EDGE_TYPES.indexOf(edge.type) === -1) {
      errors.push("字段 type 取值必须为 " + EDGE_TYPES.join(" / ") + " 之一");
    }
    if (EDGE_DIRECTIONS.indexOf(edge.direction) === -1) {
      errors.push("字段 direction 取值必须为 directed 或 undirected");
    }
    // label：可选；存在则必须为字符串。
    if (edge.label !== undefined && edge.label !== null) {
      if (typeof edge.label !== "string") {
        errors.push("字段 label 必须为字符串");
      }
    }

    return { valid: errors.length === 0, errors: errors };
  }

  /**
   * 整图校验（Property 2 验证目标）。返回 {valid, errors, acceptedNodeIds, acceptedEdges}。
   *
   * 节点规则：
   *   - 逐个过 validateNode；非法节点被排除并记录原因。
   *   - id 必须全局唯一：重复 id 的节点除首个（首个被接纳者）外被排除，原因「节点 id 重复」。
   *   - 合法且 id 唯一的节点 id 收入 acceptedNodeIds。
   * 边规则：
   *   - 逐个过 validateEdge；非法字段边被排除并记录原因「非法字段」。
   *   - 再要求 source 与 target 都在 acceptedNodeIds、且 source!==target（无自环）。
   *   - 满足者收入 acceptedEdges；违规者记录原因（自环 / 悬挂引用）。
   * valid：当且仅当所有输入节点与边均被接纳（无任何排除）时为 true。
   * errors：列出全部排除原因。
   *
   * @param {*} nodes 节点数组（非数组按空集处理）
   * @param {*} edges 边数组（非数组按空集处理）
   * @returns {GraphValidationResult}
   */
  function validateGraph(nodes, edges) {
    var errors = [];
    var nodeList = Array.isArray(nodes) ? nodes : [];
    var edgeList = Array.isArray(edges) ? edges : [];

    /** 已接纳节点 id 列表（合法且全局唯一）。 */
    var acceptedNodeIds = [];
    /** 已接纳节点 id 集合，用于 O(1) 唯一性与悬挂引用判定。 */
    var acceptedIdSet = new Set();
    /** 已接纳边对象列表。 */
    var acceptedEdges = [];

    // —— 节点：逐个校验 + 全局 id 唯一 ——
    nodeList.forEach(function (node, index) {
      var result = validateNode(node);
      if (!result.valid) {
        errors.push("节点[" + index + "] 非法字段：" + result.errors.join("；"));
        return;
      }
      // 仅在合法节点中判定 id 唯一性：首个被接纳，后续同 id 节点排除。
      if (acceptedIdSet.has(node.id)) {
        errors.push(
          "节点[" + index + "]（id=" + node.id + "）节点 id 重复，已排除"
        );
        return;
      }
      acceptedIdSet.add(node.id);
      acceptedNodeIds.push(node.id);
    });

    // —— 边：逐个校验 + 自环排除 + 悬挂引用排除 ——
    edgeList.forEach(function (edge, index) {
      var result = validateEdge(edge);
      if (!result.valid) {
        errors.push("边[" + index + "] 非法字段：" + result.errors.join("；"));
        return;
      }
      // 自环（source===target）单独成因，优先于悬挂引用判定。
      if (edge.source === edge.target) {
        errors.push(
          "边[" + index + "]（" + edge.source + "→" + edge.target + "）自环，已排除"
        );
        return;
      }
      // 悬挂引用：source/target 必须均为已接纳节点。
      var sourceOk = acceptedIdSet.has(edge.source);
      var targetOk = acceptedIdSet.has(edge.target);
      if (!sourceOk || !targetOk) {
        var missing = [];
        if (!sourceOk) {
          missing.push("source=" + edge.source);
        }
        if (!targetOk) {
          missing.push("target=" + edge.target);
        }
        errors.push(
          "边[" + index + "] 悬挂引用（" + missing.join("，") + " 不在已接纳节点中），已排除"
        );
        return;
      }
      acceptedEdges.push(edge);
    });

    var valid =
      acceptedNodeIds.length === nodeList.length &&
      acceptedEdges.length === edgeList.length;

    return {
      valid: valid,
      errors: errors,
      acceptedNodeIds: acceptedNodeIds,
      acceptedEdges: acceptedEdges,
    };
  }

  /**
   * 校验 gsalary 子模块数据（设计 GsalarySubmodule）。
   *
   * 【保留】当前 dataLoader.js（旧形态，待任务 4.4 迁移）与 dataLoader.property.test.js
   * 仍依赖 Schema.validateGsalaryModule；为不破坏现存测试，本函数原样保留。
   *
   * 必需字段：id、name、description、parentModule、status。
   * 可选字段：mindMap（存在时过 validateMindMap）、changelog（存在时为数组，逐条校验）。
   *
   * @param {*} data 子模块数据
   * @returns {ValidationResult}
   */
  function validateGsalaryModule(data) {
    var errors = [];

    if (!isPlainObject(data)) {
      errors.push("gsalary 子模块数据必须为对象");
      return { valid: false, errors: errors };
    }

    if (!isNonEmptyString(data.id)) {
      errors.push("缺少必需字段 id（非空字符串）");
    }
    if (!isNonEmptyString(data.name)) {
      errors.push("缺少必需字段 name（非空字符串）");
    }
    if (typeof data.description !== "string") {
      errors.push("缺少必需字段 description（字符串）");
    }
    if (!(data.parentModule === null || typeof data.parentModule === "string")) {
      errors.push("字段 parentModule 必须为字符串或 null");
    }
    if (!isNonEmptyString(data.status)) {
      errors.push("缺少必需字段 status（非空字符串）");
    }

    // mindMap：可选；存在则必须通过思维导图结构校验。
    if (data.mindMap !== undefined && data.mindMap !== null) {
      var mindMapResult = validateMindMap(data.mindMap);
      if (!mindMapResult.valid) {
        mindMapResult.errors.forEach(function (reason) {
          errors.push("mindMap 校验失败：" + reason);
        });
      }
    }

    // changelog：可选；存在则必须为数组，逐条校验关键字段。
    if (data.changelog !== undefined && data.changelog !== null) {
      var changelogErrors = validateChangelog(data.changelog, "模块");
      for (var ci = 0; ci < changelogErrors.length; ci += 1) {
        errors.push(changelogErrors[ci]);
      }
    }

    return { valid: errors.length === 0, errors: errors };
  }

  /**
   * 递归校验单个页面节点（设计 PageNode，旧前端项目森林）。
   *
   * 【保留】供旧 validateFrontendProject 使用。层级 level/parentId/children 相关校验保留于此；
   * 与层级无关的前端页面字段校验（pageType/formFields/errorHandling/permissionMatrix）
   * 已抽出为 validatePageFields，由本函数与新 validateNode 共用。
   *
   * @param {*} node 页面节点
   * @param {number} depth 当前层级深度（首页为 1）
   * @param {Map<string, number>} idCounts 项目内 id 计数（用于唯一性校验）
   * @param {string} pathLabel 错误信息定位标签
   * @returns {string[]} 错误原因
   */
  function validatePageNode(node, depth, idCounts, pathLabel) {
    var errors = [];

    if (!isPlainObject(node)) {
      errors.push(pathLabel + " 必须为对象");
      return errors;
    }

    if (!isNonEmptyString(node.id)) {
      errors.push(pathLabel + " 缺少必需字段 id（非空字符串）");
    } else {
      idCounts.set(node.id, (idCounts.get(node.id) || 0) + 1);
    }
    if (!isNonEmptyString(node.name)) {
      errors.push(pathLabel + " 缺少必需字段 name（非空字符串）");
    }

    // 层级深度约束（需求 8.1）：不超过三层。
    if (depth > MAX_FRONTEND_DEPTH) {
      errors.push(pathLabel + " 层级深度 " + depth + " 超过上限 " + MAX_FRONTEND_DEPTH);
    }

    // level 取值约束（设计 PageNode.level）。
    if (!(node.level === 1 || node.level === 2 || node.level === 3)) {
      errors.push(pathLabel + " 字段 level 必须为 1、2 或 3");
    }

    // parentId 约束（需求 8.2）：首页（level=1）为 null，其余为非空字符串。
    if (node.level === 1) {
      if (node.parentId !== null) {
        errors.push(pathLabel + " 首页节点的 parentId 必须为 null");
      }
    } else if (!isNonEmptyString(node.parentId)) {
      errors.push(pathLabel + " 非首页节点必须有非空字符串 parentId");
    }

    // 前端页面字段（pageType/formFields/errorHandling/permissionMatrix）：复用抽出的内部函数。
    var fieldErrors = validatePageFields(node, pathLabel);
    for (var f = 0; f < fieldErrors.length; f += 1) {
      errors.push(fieldErrors[f]);
    }

    // 子节点递归。
    var children = node.children;
    if (children === undefined || children === null) {
      // 叶子节点。
    } else if (!Array.isArray(children)) {
      errors.push(pathLabel + " 字段 children 必须为数组");
    } else {
      children.forEach(function (child, index) {
        var childErrors = validatePageNode(
          child,
          depth + 1,
          idCounts,
          pathLabel + ".children[" + index + "]"
        );
        for (var c = 0; c < childErrors.length; c += 1) {
          errors.push(childErrors[c]);
        }
      });
    }

    return errors;
  }

  /**
   * 校验前端项目层级数据（设计 FrontendProject）。
   *
   * 【保留】当前 dataLoader.js（旧形态，待任务 4.4 迁移）与 dataLoader.property.test.js
   * 仍依赖 Schema.validateFrontendProject；为不破坏现存测试，本函数原样保留。
   *
   * @param {*} data 前端项目数据
   * @returns {ValidationResult}
   */
  function validateFrontendProject(data) {
    var errors = [];

    if (!isPlainObject(data)) {
      errors.push("前端项目数据必须为对象");
      return { valid: false, errors: errors };
    }

    if (!isNonEmptyString(data.id)) {
      errors.push("缺少必需字段 id（非空字符串）");
    } else if (FRONTEND_PROJECT_IDS.indexOf(data.id) === -1) {
      errors.push("字段 id 取值必须为 " + FRONTEND_PROJECT_IDS.join(" / ") + " 之一");
    }
    if (!isNonEmptyString(data.name)) {
      errors.push("缺少必需字段 name（非空字符串）");
    }

    if (!Array.isArray(data.pages)) {
      errors.push("缺少必需字段 pages（数组）");
      return { valid: errors.length === 0, errors: errors };
    }

    /** 项目内页面 id 计数，用于唯一性校验。 */
    var idCounts = new Map();
    data.pages.forEach(function (page, index) {
      var pageErrors = validatePageNode(page, 1, idCounts, "pages[" + index + "]");
      for (var p = 0; p < pageErrors.length; p += 1) {
        errors.push(pageErrors[p]);
      }
    });

    // 页面 id 唯一性。
    var duplicateIds = [];
    idCounts.forEach(function (count, id) {
      if (count > 1) {
        duplicateIds.push(id);
      }
    });
    if (duplicateIds.length > 0) {
      errors.push("页面节点 id 在项目内不唯一：" + duplicateIds.join(", "));
    }

    return { valid: errors.length === 0, errors: errors };
  }

  // ---------------------------------------------------------------------------
  // 双模式暴露
  // ---------------------------------------------------------------------------
  var Schema = {
    // 图模型校验（任务 3.1 新增）
    validateNode: validateNode,
    validateEdge: validateEdge,
    validateGraph: validateGraph,
    // 详情增强校验（业务流程图 / 错误码清单）
    validateFlowDiagram: validateFlowDiagram,
    validateErrorCodes: validateErrorCodes,
    validateExternalApis: validateExternalApis,
    // 思维导图校验（保留，Property 5）
    validateMindMap: validateMindMap,
    // 旧版数据切片校验（保留：当前 dataLoader 及其属性测试仍引用）
    validateGsalaryModule: validateGsalaryModule,
    validateFrontendProject: validateFrontendProject,
  };

  // 运行时：挂载到全局 GigViz 命名空间（经典脚本，file:// 兼容）
  global.GigViz = global.GigViz || {};
  global.GigViz.Schema = Schema;

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本下 module 未定义将跳过
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Schema;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
