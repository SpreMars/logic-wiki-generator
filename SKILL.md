---
name: logic-wiki-generator
description: 为任意代码项目生成或更新一套「知识图谱 + wiki 词条」的纯静态可视化平台（项目逻辑可视化）。当用户想把一个项目的功能/页面结构、模块关系、前后端对应可视化成可交互图谱与 wiki，或说"给这个项目做个逻辑 wiki / 逻辑可视化 / 知识图谱"，或想"根据最新代码更新已有的逻辑 wiki"时，使用本技能。已存在则按 git 提交记录增量更新，不存在则新建。
---

# Logic Wiki Generator

把任意项目的逻辑结构生成为一套**纯静态单页应用（SPA）**：以 Cytoscape.js 渲染「全局知识图谱」（项目=复合节点团，团内是功能/页面节点，团间是关系边），配合右侧滑出的 **wiki 词条**（职责、代码位置、内部思维导图、变更时间线、前端页面专属信息）。产物可 `file://` 直接打开、无需构建。

平台分两部分：**通用 SPA 外壳**（`assets/shell/`，原样复用、项目无关）+ **项目专属数据**（`data/graph/*.js` 自注册文件，由本技能生成）。本技能 = 部署外壳 + 由 agent 驱动的「读代码 → 产出数据」+ 基于 git 的增量更新。

## 何时用 / 触发

- "给这个项目做一个逻辑可视化 / 逻辑 wiki / 知识图谱平台"
- "把项目的功能和页面、模块关系画成可交互图谱"
- "根据最新的提交更新这个项目的逻辑 wiki"

## 运行前：判定创建还是更新

1. 确定**目标项目根目录**（默认当前工作目录）与**输出目录**（默认 `<项目根>/docs/logic-wiki/`，可由用户指定）。
2. 看输出目录里是否存在状态文件 `.logic-wiki-state.json`：
   - **存在 → 走「更新路径」**
   - **不存在 → 走「创建路径」**
3. 语言默认**中文**，所有面向用户的产出文本用中文。

> 脚本目录记为 `<SKILL>/scripts/`，外壳记为 `<SKILL>/assets/shell/`，参考文档在 `<SKILL>/references/`。运行 `*.mjs` 用 `node`（需 Node 18+）。

## 创建路径

1. **部署外壳**：
   ```bash
   node <SKILL>/scripts/scaffold.mjs <SKILL>/assets/shell <输出目录> --title "<项目名> 逻辑可视化" --subtitle "<一句话副标题>"
   ```
2. **骨架扫描**（确定性锚点）：
   ```bash
   node <SKILL>/scripts/scan-skeleton.mjs <项目根> --out <输出目录>/.skeleton.json
   ```
   产出节点候选（后端 `feature`、前端 `page`）与识别出的子项目。
3. **检查点 1（暂停确认）**：把"识别出的项目/模块/节点候选清单"呈现给用户，确认或调整范围后再深挖。大项目尤其要先对齐范围。
4. **语义分析**：按 `references/analysis-playbook.md` 与 `references/data-model.md`，在骨架基础上逐节点补全 `summary`/`description`/`codeRefs`（真实类全名或文件路径，务必准确）/`mindMap`/`status`，前端 `page` 补页面专属字段；按 `references/edge-types.md` 判定五类关系边。按项目分批，避免一次吞入过多上下文。
5. **产出自注册数据文件**：按项目写 `data/graph/<project>.nodes.js`、`<project>.edges.js`，跨项目关系写 `data/graph/cross-project.edges.js`，并在 `data/manifest.js` 登记（先 nodes 后 edges）。
6. **校验**：对照 `data-model.md` 的校验门禁（id 唯一、边引用完整、type 合法、无自环、mindMap 约束）；不合规项丢弃并报告。
7. **写状态文件**：
   ```bash
   node <SKILL>/scripts/state.mjs init <输出目录> <当前HEAD的SHA> zh
   ```
   随后把 `projects`、`fileNodeMap`（文件→节点 id）、每个 `nodes[id].lastHash`（节点内容指纹）补全写入状态文件（见下"状态文件维护"）。
8. **收尾**：报告生成了哪些项目/节点/边；**检查点 4** 询问用户是否要本地预览（默认只给命令，不自动启服务）：
   `cd <输出目录> && python3 -m http.server 8000` 或直接 `file://` 打开 `index.html`。

## 更新路径

1. 读状态文件取 `lastCommit`：`node <SKILL>/scripts/state.mjs read <输出目录>`
2. 算变更：
   ```bash
   node <SKILL>/scripts/git-delta.mjs <项目根> <lastCommit> HEAD > <输出目录>/.delta.json
   ```
   若输出含 `error`（非 git 仓库 / SHA 失效）→ 提示并降级为「创建路径」全量重建。
3. 定位受影响节点：
   ```bash
   node <SKILL>/scripts/map-files-to-nodes.mjs <输出目录> <输出目录>/.delta.json
   ```
   得 `affectedNodes` / `addedFiles` / `removedFiles` / `unmappedFiles`。
4. **只重分析受影响节点**：
   - `affectedNodes`：重新分析并准备新数据。
   - `addedFiles`：判断是否要新建节点。
   - `removedFiles`：**检查点 3**——与用户确认是否移除对应节点。
   - `unmappedFiles`（兜底）：把其所属目录/模块整体交给自己复查，不要静默跳过。
5. **智能合并**（保留人工修改，核心）：对每个受影响节点，比对状态文件里记录的 `lastHash` 与当前数据文件中该节点的实际内容：
   - 一致（未被人工改过）→ 安全覆盖为新结果。
   - 不一致（人工改过）→ 逐字段合并：代码事实型字段（`codeRefs`、结构）用新结果更新；叙述型字段（`description`/`summary` 等人工润色）尽量保留；无法自动判定的冲突 → **检查点 2**，暂停询问用户保留/覆盖。
6. 更新对应数据文件与 `manifest.js`，重跑校验。
7. **推进状态**：`node <SKILL>/scripts/state.mjs set-commit <输出目录> <新HEAD的SHA>`，并刷新 `fileNodeMap` 与受影响节点的 `lastHash`。
8. 报告本次更新了哪些节点/边、移除了什么、保留了哪些人工修改。

## 状态文件维护

`.logic-wiki-state.json`（在输出目录内）字段见 `references/data-model.md` 同款约定。关键：
- `lastCommit`：上次生成基于的 SHA。
- `fileNodeMap`：`{ "相对文件路径": ["节点id", ...] }`，更新定位的核心，每次生成/更新后刷新。
- `nodes[id].lastHash`：该节点数据的内容指纹，用于判断是否被人工改过（智能合并依据）。
- `nodes[id].humanEdited`：可选标记。

## 检查点汇总（与用户的暂停确认）

1. 创建路径深挖前——确认识别出的项目/节点候选清单。
2. 更新路径——无法自动合并的冲突。
3. 更新路径——删除文件导致的节点移除。
4. 收尾——是否自动启本地预览（默认否，只给命令）。

每个检查点都给清晰选项，不替用户做不可逆决定。

## 适用范围与降级

- 优先做扎实**主流 Web 全栈**（Java/Spring 等后端 + React/RN/Vue 等前端），完整支持五类边；其它语言/类型"尽力而为"产出骨架。
- 非 git 仓库 → 更新不可用，降级为创建。
- 输出目录已存在但无状态文件（外部手搓） → 暂停询问：重建 / 当作创建覆盖 / 退出。
- 单个数据文件失败不阻断其余（故障隔离）。

## 参考文件

- `references/data-model.md` —— GraphNode / GraphEdge / mindMap 字段与校验门禁、状态文件字段。
- `references/edge-types.md` —— 五类边定义与判定优先级、反例。
- `references/analysis-playbook.md` —— 语义分析与智能合并的详细指引、检查点。
