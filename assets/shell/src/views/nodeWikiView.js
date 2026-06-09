/*
 * nodeWikiView.js —— wiki 词条侧栏（src/views/nodeWikiView.js）
 * 任务 7.3 / 设计「Components and Interfaces: nodeWikiView」、需求 6（词条内容）、需求 7（关联跳转）
 *
 * 职责：
 *   点击图谱节点后，从 Registry 读取该节点数据，在词条侧栏（#wiki-panel）内渲染该节点的
 *   wiki 词条。本视图吸收早期 moduleDetailView（变更时间线 + 内部小图）与 pageNodeView
 *   （前端页面字段：页面类型 / 表单字段 / 错误处理 / 权限矩阵）两者的渲染逻辑。
 *
 *   词条结构（按顺序）：
 *     1. 头部：名称 / 所属项目 / 节点类型（feature→后端功能、page→前端页面）/ 状态徽章 / 一句话职责
 *     2. 详细描述（description，缺失则省略）
 *     3. 代码位置（codeRefs 逐条，缺失/空则省略该区）
 *     4. 节点内部小思维导图（node.mindMap 存在时用 MindMapRenderer.render 渲染到子容器；
 *        渲染抛错时 try/catch 捕获，仅该区域用 errorView 提示「思维导图渲染失败」，不影响其余，需求 6.8）
 *     5. 变更时间线（node.changelog 经 timelineSort.sortChangelog 倒序后逐条渲染；
 *        空/缺失 → errorView.renderEmptyState「暂无变更记录」，需求 6.4）
 *     6. 前端页面专属（仅 kind==='page'）：
 *        - 页面类型 pageType（展示型/表单型）；展示型标注「该页面不包含表单」（需求 6.5）
 *        - 表单型：逐字段渲染 输入限制/格式要求/默认值（defaultValue 为 null → 「无默认值」，需求 6.5）
 *        - 错误处理 errorHandling：每条渲染 提示文案(message) + 弹窗样式(dialogStyle)；缺失/空 → 空状态（需求 6.6、6.7）
 *        - 权限矩阵 permissionMatrix：每个 role×operation 标注「可执行/不可执行」；缺失/空 → 空状态（需求 6.6、6.7）
 *     7. 关联区：Registry.getNeighbors(nodeId) → {incoming, outgoing}，按五类 type 分组列出入边/出边；
 *        每条关联项展示「目标节点名称 + 关系类型」并为可点击元素（需求 7.1、7.2）。
 *        点击 → graphView.focus(targetId)（若可用）+ Router.navigate({view:'node', params:{nodeId:targetId}})（需求 7.4）。
 *        目标节点不存在 → 标注「目标不可用」并禁用点击，其余关联项仍可点击（需求 7.5）。
 *        关联为空 → 空状态提示。
 *
 * 安全：所有外部传入文案一律通过 textContent 写入，不使用 innerHTML（沿用早期安全约定）。
 *
 * 运行时 / 测试双形态（与 registry.js / errorView.js / timelineSort.js 一致）：
 *   - 运行时（浏览器，含 file://）：以「经典脚本」被 index.html 通过 <script src> 引入，
 *     执行下方 IIFE 后挂载到全局命名空间 `GigViz.nodeWikiView`。经典脚本不含顶层 ESM
 *     `export`（否则在 file:// 下整页解析失败），故此处不使用 ES `export`。
 *   - 测试（Vitest + jsdom）：以副作用导入加载本文件后通过 `globalThis.GigViz.nodeWikiView`
 *     访问被测逻辑；同时提供 CommonJS module.exports 互操作。
 *
 * 依赖（运行时从全局命名空间延迟读取，规避脚本加载顺序问题）：
 *   - GigViz.Registry：getNode(id) / getNeighbors(id)
 *   - GigViz.timelineSort.sortChangelog(entries)
 *   - GigViz.MindMapRenderer.render(container, root, options)（兼容历史别名 GigViz.mindmap）
 *   - GigViz.errorView：renderEmptyState / renderPlaceholder
 *   - GigViz.graphView.focus(id)（可选；存在则联动图谱聚焦）
 *   - GigViz.Router.navigate(route)（hash 同步）
 */
(function (global) {
  "use strict";

  const GigViz = (global.GigViz = global.GigViz || {});

  // —— 关系类型展示文案与遍历顺序（设计 GraphEdge.type / 需求 5.1、7.1）——
  const RELATION_TYPE_LABELS = {
    call: "调用/依赖",
    flow: "业务流上下游",
    "fe-be": "前后端对应",
    data: "数据/领域共享",
    module: "同模块归属",
  };
  const RELATION_TYPE_ORDER = ["call", "flow", "fe-be", "data", "module"];

  // —— 节点类型展示文案（设计 GraphNode.kind / 需求 6.1）——
  const KIND_LABELS = {
    feature: "后端功能",
    page: "前端页面",
  };

  // ---------------------------------------------------------------------------
  // 运行时依赖访问器（延迟读取全局命名空间）
  // ---------------------------------------------------------------------------

  function getDocument() {
    if (typeof document !== "undefined" && document) return document;
    if (global && global.document) return global.document;
    return null;
  }

  function getRegistry() {
    return (GigViz && GigViz.Registry) || null;
  }

  function getTimelineSort() {
    return (GigViz && GigViz.timelineSort) || null;
  }

  /** 思维导图渲染器：优先 MindMapRenderer，兼容历史别名 GigViz.mindmap。 */
  function getMindMapRenderer() {
    return (GigViz && (GigViz.MindMapRenderer || GigViz.mindmap)) || null;
  }

  function getErrorView() {
    return (GigViz && GigViz.errorView) || null;
  }

  function getGraphView() {
    return (GigViz && GigViz.graphView) || null;
  }

  function getRouter() {
    return (GigViz && GigViz.Router) || null;
  }

  // ---------------------------------------------------------------------------
  // DOM 辅助
  // ---------------------------------------------------------------------------

  function isElement(node) {
    return !!node && typeof node === "object" && node.nodeType === 1;
  }

  function clearContainer(container) {
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }
  }

  /**
   * 创建带类名与（可选）文本的元素；文本一律以 textContent 写入。
   * @param {Document} doc
   * @param {string} tag
   * @param {string} [className]
   * @param {string} [text]
   * @returns {Element}
   */
  function el(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  /**
   * 创建一个带标题的词条区块（section + h3 标题），返回 { section, body }。
   * body 为内容承载子容器，调用方向其追加内容。
   */
  function createSection(doc, titleText, sectionClass) {
    const section = el(doc, "section", "wiki-section" + (sectionClass ? " " + sectionClass : ""));
    section.appendChild(el(doc, "h3", "wiki-section__title", titleText));
    const body = el(doc, "div", "wiki-section__body");
    section.appendChild(body);
    return { section: section, body: body };
  }

  /** 判断是否为非空数组。 */
  function isNonEmptyArray(value) {
    return Array.isArray(value) && value.length > 0;
  }

  // ---------------------------------------------------------------------------
  // 各区块渲染
  // ---------------------------------------------------------------------------

  /** 1. 头部：名称 / 所属项目 / 节点类型 / 状态徽章 / 一句话职责。 */
  function renderHeader(doc, node) {
    const header = el(doc, "header", "wiki-header");

    header.appendChild(el(doc, "h2", "wiki-header__name", node.name));

    const meta = el(doc, "div", "wiki-header__meta");
    meta.appendChild(el(doc, "span", "wiki-header__project", "所属项目：" + (node.project || "")));
    const kindLabel = KIND_LABELS[node.kind] || node.kind || "";
    meta.appendChild(el(doc, "span", "wiki-header__kind", "类型：" + kindLabel));

    // 状态徽章
    const badge = el(doc, "span", "wiki-header__status status-badge", node.status || "");
    meta.appendChild(badge);
    header.appendChild(meta);

    // 一句话职责
    header.appendChild(el(doc, "p", "wiki-header__summary", node.summary || ""));

    return header;
  }

  /** 2. 详细描述（description，缺失则省略该区）。 */
  function renderDescription(doc, node) {
    if (typeof node.description !== "string" || node.description.length === 0) {
      return null;
    }
    const sec = createSection(doc, "详细描述", "wiki-description");
    sec.body.appendChild(el(doc, "p", "wiki-description__text", node.description));
    return sec.section;
  }

  /** 3. 代码位置（codeRefs 逐条，缺失/空则省略该区）。 */
  function renderCodeRefs(doc, node) {
    if (!isNonEmptyArray(node.codeRefs)) {
      return null;
    }
    const sec = createSection(doc, "代码位置", "wiki-coderefs");
    const list = el(doc, "ul", "wiki-coderefs__list");
    for (let i = 0; i < node.codeRefs.length; i++) {
      const ref = node.codeRefs[i];
      if (typeof ref !== "string") continue;
      list.appendChild(el(doc, "li", "wiki-coderefs__item", ref));
    }
    sec.body.appendChild(list);
    return sec.section;
  }

  /**
   * 4. 节点内部小思维导图（node.mindMap 存在时渲染；无则返回 null 不渲染该区）。
   * 渲染抛错时 try/catch 捕获，仅在该区域用 errorView 提示「思维导图渲染失败」（需求 6.8）。
   */
  function renderMindMap(doc, node) {
    if (!node.mindMap || typeof node.mindMap !== "object") {
      return null;
    }
    const sec = createSection(doc, "节点内部思维导图", "wiki-mindmap");
    const mmContainer = el(doc, "div", "wiki-mindmap__canvas");
    sec.body.appendChild(mmContainer);

    const renderer = getMindMapRenderer();
    const errorView = getErrorView();
    try {
      if (renderer && typeof renderer.render === "function") {
        // 词条内小图无需独立工具栏（createToolbar:false）。
        renderer.render(mmContainer, node.mindMap, { createToolbar: false });
      } else if (errorView && typeof errorView.renderEmptyState === "function") {
        errorView.renderEmptyState(mmContainer, "思维导图渲染失败");
      }
    } catch (err) {
      // 渲染抛错：仅该区域提示，不影响词条其余与图谱主视图（需求 6.8）。
      if (errorView && typeof errorView.renderPlaceholder === "function") {
        errorView.renderPlaceholder(mmContainer, { message: "思维导图渲染失败" });
      } else {
        clearContainer(mmContainer);
        mmContainer.appendChild(el(doc, "p", "wiki-mindmap__error", "思维导图渲染失败"));
      }
    }
    return sec.section;
  }

  /**
   * 5. 变更时间线（changelog 经 sortChangelog 倒序逐条渲染；
   * 空/缺失 → errorView.renderEmptyState「暂无变更记录」，需求 6.4）。
   */
  function renderChangelog(doc, node) {
    const sec = createSection(doc, "变更记录", "wiki-changelog");
    const errorView = getErrorView();

    if (!isNonEmptyArray(node.changelog)) {
      if (errorView && typeof errorView.renderEmptyState === "function") {
        errorView.renderEmptyState(sec.body, "暂无变更记录");
      } else {
        sec.body.appendChild(el(doc, "p", "empty-state__text", "暂无变更记录"));
      }
      return sec.section;
    }

    const timelineSort = getTimelineSort();
    const entries =
      timelineSort && typeof timelineSort.sortChangelog === "function"
        ? timelineSort.sortChangelog(node.changelog)
        : node.changelog.slice();

    const list = el(doc, "ol", "wiki-changelog__list");
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i] || {};
      const item = el(doc, "li", "wiki-changelog__item");
      item.appendChild(el(doc, "span", "wiki-changelog__date", entry.date || ""));
      if (typeof entry.type === "string" && entry.type.length > 0) {
        item.appendChild(el(doc, "span", "wiki-changelog__type", entry.type));
      }
      item.appendChild(el(doc, "div", "wiki-changelog__title", entry.title || ""));
      if (typeof entry.description === "string" && entry.description.length > 0) {
        item.appendChild(el(doc, "p", "wiki-changelog__desc", entry.description));
      }
      list.appendChild(item);
    }
    sec.body.appendChild(list);
    return sec.section;
  }

  /**
   * 6a. 页面类型（仅 page）：展示型标注「该页面不包含表单」；表单型逐字段渲染三项。
   */
  function renderPageType(doc, node) {
    const sec = createSection(doc, "页面类型", "wiki-pagetype");
    const pageType = node.pageType;
    sec.body.appendChild(el(doc, "p", "wiki-pagetype__value", "页面类型：" + (pageType || "")));

    if (pageType === "表单型页面") {
      if (isNonEmptyArray(node.formFields)) {
        const list = el(doc, "ul", "wiki-formfields__list");
        for (let i = 0; i < node.formFields.length; i++) {
          const field = node.formFields[i] || {};
          const item = el(doc, "li", "wiki-formfields__item");
          item.appendChild(el(doc, "div", "wiki-formfields__name", field.name || ""));
          // 三项：输入限制 / 格式要求 / 默认值（null → 「无默认值」）
          item.appendChild(
            el(doc, "div", "wiki-formfields__constraints", "输入限制：" + (field.constraints || ""))
          );
          item.appendChild(
            el(doc, "div", "wiki-formfields__format", "格式要求：" + (field.format || ""))
          );
          const defaultText =
            field.defaultValue === null || field.defaultValue === undefined
              ? "无默认值"
              : String(field.defaultValue);
          item.appendChild(
            el(doc, "div", "wiki-formfields__default", "默认值：" + defaultText)
          );
          list.appendChild(item);
        }
        sec.body.appendChild(list);
      }
    } else if (pageType === "展示型页面") {
      // 展示型省略表单字段并标注不含表单（需求 6.5）。
      sec.body.appendChild(el(doc, "p", "wiki-pagetype__note", "该页面不包含表单"));
    }
    return sec.section;
  }

  /**
   * 6b. 错误处理 errorHandling：每条 message + dialogStyle；缺失/空 → 空状态（需求 6.6、6.7）。
   */
  function renderErrorHandling(doc, node) {
    const sec = createSection(doc, "错误处理", "wiki-errorhandling");
    const errorView = getErrorView();

    if (!isNonEmptyArray(node.errorHandling)) {
      if (errorView && typeof errorView.renderEmptyState === "function") {
        errorView.renderEmptyState(sec.body, "暂无错误处理规则");
      } else {
        sec.body.appendChild(el(doc, "p", "empty-state__text", "暂无错误处理规则"));
      }
      return sec.section;
    }

    const list = el(doc, "ul", "wiki-errorhandling__list");
    for (let i = 0; i < node.errorHandling.length; i++) {
      const rule = node.errorHandling[i] || {};
      const item = el(doc, "li", "wiki-errorhandling__item");
      if (typeof rule.errorType === "string" && rule.errorType.length > 0) {
        item.appendChild(el(doc, "div", "wiki-errorhandling__type", rule.errorType));
      }
      // 必备两项（需求 6.6）：提示文案 + 弹窗样式
      item.appendChild(el(doc, "div", "wiki-errorhandling__message", "提示文案：" + (rule.message || "")));
      item.appendChild(
        el(doc, "div", "wiki-errorhandling__dialog", "弹窗样式：" + (rule.dialogStyle || ""))
      );
      list.appendChild(item);
    }
    sec.body.appendChild(list);
    return sec.section;
  }

  /**
   * 6c. 权限矩阵 permissionMatrix：每个 role×operation 标注「可执行/不可执行」；
   * 缺失/空 → 空状态（需求 6.6、6.7）。以表格呈现，便于覆盖全部单元格。
   */
  function renderPermissionMatrix(doc, node) {
    const sec = createSection(doc, "权限矩阵", "wiki-permission");
    const errorView = getErrorView();

    const matrix = node.permissionMatrix;
    const hasMatrix =
      matrix &&
      typeof matrix === "object" &&
      isNonEmptyArray(matrix.roles) &&
      isNonEmptyArray(matrix.operations);

    if (!hasMatrix) {
      if (errorView && typeof errorView.renderEmptyState === "function") {
        errorView.renderEmptyState(sec.body, "暂无权限矩阵");
      } else {
        sec.body.appendChild(el(doc, "p", "empty-state__text", "暂无权限矩阵"));
      }
      return sec.section;
    }

    const cells = matrix.cells && typeof matrix.cells === "object" ? matrix.cells : {};
    const table = el(doc, "table", "wiki-permission__table");

    // 表头：首列为「角色 \ 操作」，其余为各操作。
    const thead = el(doc, "thead");
    const headRow = el(doc, "tr");
    headRow.appendChild(el(doc, "th", "wiki-permission__corner", "角色 \\ 操作"));
    for (let o = 0; o < matrix.operations.length; o++) {
      headRow.appendChild(el(doc, "th", "wiki-permission__op", String(matrix.operations[o])));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    // 表体：每行一个角色，每个 role×operation 单元格标注「可执行/不可执行」。
    const tbody = el(doc, "tbody");
    for (let r = 0; r < matrix.roles.length; r++) {
      const role = matrix.roles[r];
      const row = el(doc, "tr");
      row.appendChild(el(doc, "th", "wiki-permission__role", String(role)));
      const roleCells = cells[role] && typeof cells[role] === "object" ? cells[role] : {};
      for (let o = 0; o < matrix.operations.length; o++) {
        const op = matrix.operations[o];
        const can = roleCells[op] === true;
        const td = el(doc, "td", "wiki-permission__cell" + (can ? " is-allowed" : " is-denied"), can ? "可执行" : "不可执行");
        row.appendChild(td);
      }
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    sec.body.appendChild(table);
    return sec.section;
  }

  // ---------------------------------------------------------------------------
  // 业务流程图（flowDiagram）与错误码清单（errorCodes）
  // ---------------------------------------------------------------------------

  /** 流程步骤类型 → 展示文案。 */
  const FLOW_KIND_LABELS = {
    start: "开始",
    process: "处理",
    decision: "判断",
    io: "输入/输出",
    end: "结束",
  };

  /**
   * 业务流程图：以「步骤卡片 + 箭头」的纵向流程呈现 node.flowDiagram.steps。
   * 每步展示序号、类型徽章、标签、可选备注，以及指向的下一步（next，标注目标步骤名）。
   * 缺失/空则返回 null（不渲染该区）。
   */
  function renderFlowDiagram(doc, node) {
    const flow = node.flowDiagram;
    if (!flow || typeof flow !== "object" || !isNonEmptyArray(flow.steps)) {
      return null;
    }
    const sec = createSection(doc, "业务流程图", "wiki-flow");

    // 建立 id → label 映射，便于把 next 目标渲染为可读名称。
    const idToLabel = {};
    for (let i = 0; i < flow.steps.length; i++) {
      const s = flow.steps[i] || {};
      if (typeof s.id === "string") idToLabel[s.id] = s.label || s.id;
    }

    const list = el(doc, "ol", "wiki-flow__list");
    for (let i = 0; i < flow.steps.length; i++) {
      const step = flow.steps[i] || {};
      const item = el(doc, "li", "wiki-flow__step wiki-flow__step--" + (step.kind || "process"));

      const head = el(doc, "div", "wiki-flow__step-head");
      head.appendChild(el(doc, "span", "wiki-flow__step-index", String(i + 1)));
      const kindLabel = FLOW_KIND_LABELS[step.kind] || FLOW_KIND_LABELS.process;
      head.appendChild(el(doc, "span", "wiki-flow__step-kind", kindLabel));
      head.appendChild(el(doc, "span", "wiki-flow__step-label", step.label || step.id || ""));
      item.appendChild(head);

      if (typeof step.note === "string" && step.note.length > 0) {
        item.appendChild(el(doc, "p", "wiki-flow__step-note", step.note));
      }

      // 分支/后继：标注下一步（判断节点常有多个分支）。
      if (isNonEmptyArray(step.next)) {
        const nextWrap = el(doc, "div", "wiki-flow__step-next");
        for (let n = 0; n < step.next.length; n++) {
          const targetId = step.next[n];
          const targetLabel = idToLabel[targetId] || targetId;
          nextWrap.appendChild(
            el(doc, "span", "wiki-flow__next-target", "→ " + targetLabel)
          );
        }
        item.appendChild(nextWrap);
      }
      list.appendChild(item);
    }
    sec.body.appendChild(list);
    return sec.section;
  }

  /**
   * 错误码清单：以表格罗列 node.errorCodes（错误码 / 错误信息 / HTTP 状态 / 触发场景）。
   * 缺失/空则返回 null（不渲染该区）。
   */
  function renderErrorCodes(doc, node) {
    if (!isNonEmptyArray(node.errorCodes)) {
      return null;
    }
    const sec = createSection(doc, "错误码", "wiki-errorcodes");
    const table = el(doc, "table", "wiki-errorcodes__table");

    const thead = el(doc, "thead");
    const headRow = el(doc, "tr");
    headRow.appendChild(el(doc, "th", "wiki-errorcodes__th", "错误码"));
    headRow.appendChild(el(doc, "th", "wiki-errorcodes__th", "错误信息"));
    headRow.appendChild(el(doc, "th", "wiki-errorcodes__th", "HTTP 状态"));
    headRow.appendChild(el(doc, "th", "wiki-errorcodes__th", "触发场景"));
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = el(doc, "tbody");
    for (let i = 0; i < node.errorCodes.length; i++) {
      const entry = node.errorCodes[i] || {};
      const row = el(doc, "tr", "wiki-errorcodes__row");
      row.appendChild(el(doc, "td", "wiki-errorcodes__code", entry.code || ""));
      row.appendChild(el(doc, "td", "wiki-errorcodes__message", entry.message || ""));
      const httpText =
        entry.httpStatus === undefined || entry.httpStatus === null
          ? "—"
          : String(entry.httpStatus);
      row.appendChild(el(doc, "td", "wiki-errorcodes__http", httpText));
      row.appendChild(el(doc, "td", "wiki-errorcodes__scenario", entry.scenario || "—"));
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    sec.body.appendChild(table);
    return sec.section;
  }

  /**
   * 第三方调用接口：罗列 node.externalApis（按 provider + 接口分组），每组下用表格列出
   * 该三方接口的「返回码 / 含义 / 触发场景」。用于呈现「三方接口的编码与错误码」。
   * 缺失/空则返回 null（不渲染该区）。
   */
  function renderExternalApis(doc, node) {
    if (!isNonEmptyArray(node.externalApis)) {
      return null;
    }
    const sec = createSection(doc, "第三方调用接口", "wiki-external");
    for (let i = 0; i < node.externalApis.length; i++) {
      const entry = node.externalApis[i] || {};
      const group = el(doc, "div", "wiki-external__group");

      // 组头：服务商 + 接口名（+ 编码体系说明）
      const head = el(doc, "div", "wiki-external__head");
      head.appendChild(el(doc, "span", "wiki-external__provider", entry.provider || ""));
      head.appendChild(el(doc, "span", "wiki-external__api", entry.api || ""));
      group.appendChild(head);
      if (typeof entry.codeScheme === "string" && entry.codeScheme.length > 0) {
        group.appendChild(el(doc, "p", "wiki-external__scheme", "编码体系：" + entry.codeScheme));
      }

      // 该三方接口的返回码 / 错误码表
      if (isNonEmptyArray(entry.errorCodes)) {
        const table = el(doc, "table", "wiki-external__table");
        const thead = el(doc, "thead");
        const hr = el(doc, "tr");
        hr.appendChild(el(doc, "th", "wiki-external__th", "返回码 / 错误码"));
        hr.appendChild(el(doc, "th", "wiki-external__th", "含义"));
        hr.appendChild(el(doc, "th", "wiki-external__th", "触发场景 / 处理"));
        thead.appendChild(hr);
        table.appendChild(thead);

        const tbody = el(doc, "tbody");
        for (let j = 0; j < entry.errorCodes.length; j++) {
          const ec = entry.errorCodes[j] || {};
          const row = el(doc, "tr", "wiki-external__row");
          row.appendChild(el(doc, "td", "wiki-external__code", ec.code || ""));
          row.appendChild(el(doc, "td", "wiki-external__message", ec.message || ""));
          row.appendChild(el(doc, "td", "wiki-external__scenario", ec.scenario || "—"));
          tbody.appendChild(row);
        }
        table.appendChild(tbody);
        group.appendChild(table);
      }
      sec.body.appendChild(group);
    }
    return sec.section;
  }

  /**
   * 关联跳转模式：'graph'（默认，词条侧栏内点击 → 联动图谱聚焦 + 同步 #/node/<id>）
   * 或 'wiki'（Wiki 模式详情内点击 → 仅在 Wiki 模式内打开目标详情，不与图谱交互）。
   * 由 setRelationNavMode 设置；Wiki 模式渲染前置为 'wiki'，图谱词条渲染前置回 'graph'。
   */
  var relationNavMode = "graph";

  function setRelationNavMode(mode) {
    relationNavMode = mode === "wiki" ? "wiki" : "graph";
  }

  /**
   * 关联项点击行为：
   *   - graph 模式：联动图谱聚焦（若 graphView 可用）+ 同步路由 hash（需求 7.3、7.4）。
   *   - wiki 模式：调用 wikiView.openDetail 在 Wiki 模式内打开目标详情，不触碰图谱（解耦两模式）。
   * @param {string} targetId
   */
  function handleRelationClick(targetId) {
    if (relationNavMode === "wiki") {
      var wikiView = GigViz && GigViz.wikiView;
      if (wikiView && typeof wikiView.openDetail === "function") {
        wikiView.openDetail(targetId, /*navigate*/ true);
        return;
      }
      // wikiView 不可用时退化为路由跳转（仍保持在 Wiki 模式）。
      var wikiRouter = getRouter();
      if (wikiRouter && typeof wikiRouter.navigate === "function") {
        wikiRouter.navigate({ view: "wikiNode", params: { nodeId: targetId } });
      }
      return;
    }
    const graphView = getGraphView();
    if (graphView && typeof graphView.focus === "function") {
      try {
        graphView.focus(targetId);
      } catch (err) {
        // 图谱聚焦失败不阻断路由跳转（局部失败不扩散）。
      }
    }
    const router = getRouter();
    if (router && typeof router.navigate === "function") {
      router.navigate({ view: "node", params: { nodeId: targetId } });
    }
  }

  /**
   * 构造单条关联项元素。
   *   - 目标节点存在 → <button> 可点击，文案「目标名称 · 方向 · 关系类型」。
   *   - 目标节点不存在 → <span> 禁用，文案「目标id · 方向 · 关系类型 · 目标不可用」（需求 7.5）。
   * @param {Document} doc
   * @param {string} peerId 对端节点 id
   * @param {string} typeLabel 关系类型文案
   * @param {string} directionLabel 「出边」/「入边」
   * @returns {Element}
   */
  function createRelationItem(doc, peerId, typeLabel, directionLabel) {
    const registry = getRegistry();
    const peerNode = registry && typeof registry.getNode === "function" ? registry.getNode(peerId) : null;

    if (peerNode) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "wiki-relation__item";
      btn.setAttribute("data-target-id", peerId);
      btn.appendChild(el(doc, "span", "wiki-relation__name", peerNode.name || peerId));
      btn.appendChild(el(doc, "span", "wiki-relation__dir", directionLabel));
      btn.appendChild(el(doc, "span", "wiki-relation__type", typeLabel));
      btn.addEventListener("click", function () {
        handleRelationClick(peerId);
      });
      return btn;
    }

    // 目标不可用：标注并禁用点击。
    const span = el(doc, "span", "wiki-relation__item wiki-relation__item--unavailable");
    span.setAttribute("data-target-id", peerId);
    span.setAttribute("aria-disabled", "true");
    span.appendChild(el(doc, "span", "wiki-relation__name", peerId));
    span.appendChild(el(doc, "span", "wiki-relation__dir", directionLabel));
    span.appendChild(el(doc, "span", "wiki-relation__type", typeLabel));
    span.appendChild(el(doc, "span", "wiki-relation__unavailable", "目标不可用"));
    return span;
  }

  /**
   * 7. 关联区：按五类 type 分组列出入边/出边；关联为空 → 空状态。
   * incoming 边对端为 edge.source；outgoing 边对端为 edge.target。
   */
  function renderRelations(doc, nodeId) {
    const sec = createSection(doc, "关联关系", "wiki-relations");
    const registry = getRegistry();
    const errorView = getErrorView();

    const neighbors =
      registry && typeof registry.getNeighbors === "function"
        ? registry.getNeighbors(nodeId)
        : { incoming: [], outgoing: [] };
    const incoming = Array.isArray(neighbors.incoming) ? neighbors.incoming : [];
    const outgoing = Array.isArray(neighbors.outgoing) ? neighbors.outgoing : [];

    if (incoming.length === 0 && outgoing.length === 0) {
      if (errorView && typeof errorView.renderEmptyState === "function") {
        errorView.renderEmptyState(sec.body, "暂无关联关系");
      } else {
        sec.body.appendChild(el(doc, "p", "empty-state__text", "暂无关联关系"));
      }
      return sec.section;
    }

    // 按五类 type 分组：每类内先出边后入边；无该类则跳过。
    for (let t = 0; t < RELATION_TYPE_ORDER.length; t++) {
      const type = RELATION_TYPE_ORDER[t];
      const typeLabel = RELATION_TYPE_LABELS[type];
      const outOfType = outgoing.filter(function (e) {
        return e && e.type === type;
      });
      const inOfType = incoming.filter(function (e) {
        return e && e.type === type;
      });
      if (outOfType.length === 0 && inOfType.length === 0) {
        continue;
      }

      const group = el(doc, "div", "wiki-relations__group");
      group.setAttribute("data-relation-type", type);
      group.appendChild(el(doc, "h4", "wiki-relations__group-title", typeLabel));
      const list = el(doc, "ul", "wiki-relations__list");

      for (let i = 0; i < outOfType.length; i++) {
        const li = el(doc, "li", "wiki-relations__list-item");
        li.appendChild(createRelationItem(doc, outOfType[i].target, typeLabel, "出边"));
        list.appendChild(li);
      }
      for (let j = 0; j < inOfType.length; j++) {
        const li = el(doc, "li", "wiki-relations__list-item");
        li.appendChild(createRelationItem(doc, inOfType[j].source, typeLabel, "入边"));
        list.appendChild(li);
      }

      group.appendChild(list);
      sec.body.appendChild(group);
    }
    return sec.section;
  }

  // ---------------------------------------------------------------------------
  // 对外接口
  // ---------------------------------------------------------------------------

  /**
   * 渲染节点 wiki 词条到侧栏容器。
   * @param {Element} container 词条侧栏容器（#wiki-panel）
   * @param {{ nodeId: string }} options
   * @returns {Element|null} 词条根元素；容器非法或节点不存在时返回 null
   */
  function render(container, options) {
    const doc = getDocument();
    if (!doc || !isElement(container)) {
      return null;
    }

    const opts = options || {};
    const nodeId = opts.nodeId;

    clearContainer(container);
    // 渲染时让侧栏可见（移除初始 hidden 标记）。
    container.hidden = false;

    const registry = getRegistry();
    const node =
      registry && typeof registry.getNode === "function" && typeof nodeId === "string"
        ? registry.getNode(nodeId)
        : null;

    // 节点不存在 → 用 errorView.renderPlaceholder 提示并返回 null。
    if (!node) {
      const errorView = getErrorView();
      if (errorView && typeof errorView.renderPlaceholder === "function") {
        errorView.renderPlaceholder(container, { message: "节点不存在 / 词条不可用" });
      } else {
        container.appendChild(el(doc, "p", "error-placeholder__message", "节点不存在 / 词条不可用"));
      }
      return null;
    }

    const root = el(doc, "article", "wiki");
    root.setAttribute("data-node-id", node.id);

    // 1. 头部
    root.appendChild(renderHeader(doc, node));
    // 2. 详细描述（缺失则省略）
    const descSection = renderDescription(doc, node);
    if (descSection) root.appendChild(descSection);
    // 3. 代码位置（缺失则省略）
    const codeRefsSection = renderCodeRefs(doc, node);
    if (codeRefsSection) root.appendChild(codeRefsSection);
    // 4. 节点内部小思维导图（缺失则省略该区，渲染失败仅该区提示）
    const mindMapSection = renderMindMap(doc, node);
    if (mindMapSection) root.appendChild(mindMapSection);
    // 4.5 业务流程图（缺失则省略该区）
    const flowSection = renderFlowDiagram(doc, node);
    if (flowSection) root.appendChild(flowSection);
    // 5. 变更时间线（空/缺失 → 「暂无变更记录」）
    root.appendChild(renderChangelog(doc, node));
    // 6. 前端页面专属（仅 page）
    if (node.kind === "page") {
      root.appendChild(renderPageType(doc, node));
      root.appendChild(renderErrorHandling(doc, node));
      root.appendChild(renderPermissionMatrix(doc, node));
    }
    // 6.5 错误码清单（任意类型节点，缺失则省略该区）
    const errorCodesSection = renderErrorCodes(doc, node);
    if (errorCodesSection) root.appendChild(errorCodesSection);
    // 6.6 第三方调用接口编码与错误码（缺失则省略该区）
    const externalApisSection = renderExternalApis(doc, node);
    if (externalApisSection) root.appendChild(externalApisSection);
    // 7. 关联区
    root.appendChild(renderRelations(doc, node.id));

    container.appendChild(root);
    return root;
  }

  /**
   * 关闭 / 清空词条侧栏：清空容器并加 hidden 标记。
   * @param {Element} [container] 词条侧栏容器；未传时尝试取 #wiki-panel。
   */
  function close(container) {
    const doc = getDocument();
    let target = container;
    if (!isElement(target) && doc && typeof doc.getElementById === "function") {
      target = doc.getElementById("wiki-panel");
    }
    if (!isElement(target)) {
      return;
    }
    clearContainer(target);
    target.hidden = true;
  }

  const nodeWikiView = {
    render: render,
    close: close,
    setRelationNavMode: setRelationNavMode,
  };

  // 运行时：挂载到全局 GigViz 命名空间（经典脚本，file:// 兼容）。
  GigViz.nodeWikiView = nodeWikiView;

  // CommonJS 互操作：供 Node/CJS 环境引用；浏览器经典脚本下 module 未定义将跳过。
  if (typeof module !== "undefined" && module.exports) {
    module.exports = nodeWikiView;
  }
})(
  typeof globalThis !== "undefined"
    ? globalThis
    : typeof self !== "undefined"
    ? self
    : this
);
