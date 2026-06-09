# 数据模型规范（GraphNode / GraphEdge / mindMap）

生成的全部数据文件必须符合本规范，外壳（assets/shell）才能正确渲染。数据文件为
**兼容 file:// 的自注册经典脚本**：不使用 ESM import/export，通过调用全局 `GigViz.*`
注册函数自注册。所有面向用户的文本一律使用**中文**。

## 文件形态

每个数据文件用 IIFE 包裹，并在入口缺失时静默跳过（故障隔离）：

```js
(function () {
  "use strict";
  if (typeof GigViz === "undefined" || typeof GigViz.registerNode !== "function") return;
  GigViz.registerNode({ /* ... */ });
})();
```

- 节点文件：对每个节点调用一次 `GigViz.registerNode({...})`。
- 边文件：调用一次 `GigViz.registerEdges([{...}, ...])`。
- 详情增强文件（可选）：对已注册节点调用 `GigViz.augmentNode(id, patch)` 合并补充字段，
  必须在对应 `*.nodes.js` 之后加载。

## GraphNode 字段

| 字段 | 必填 | 类型 | 说明 |
| --- | --- | --- | --- |
| `id` | 是 | string | 全局唯一，形如 `<project>:<slug>`，如 `gsalary:order` |
| `project` | 是 | string | 所属项目标识（团/分组键） |
| `kind` | 是 | string | `feature`（后端功能）或 `page`（前端页面） |
| `name` | 是 | string | 节点名称（中文） |
| `summary` | 是 | string | 一句话职责 |
| `status` | 是 | string | 状态，如 `稳定` / `开发中` / `废弃` |
| `description` | 否 | string | 详细描述 |
| `codeRefs` | 否 | string[] | 真实代码位置（类全名 / 文件路径） |
| `mindMap` | 否 | object | 节点内部小思维导图（见下） |
| `changelog` | 否 | object[] | 变更时间线，元素含 `date`、`summary` 等 |

`kind==='page'` 时附带前端页面专属字段：`pageType`、`formFields`、`errorHandling`、
`permissionMatrix`。

## mindMap 结构

树形结构，每个节点 `{ id, label, children? }`。约束：深度 ≤ 5、节点总数 ≤ 200、
id 唯一、单父（每个非根节点仅一个父）。

```js
mindMap: {
  id: "auth-root",
  label: "用户与认证",
  children: [
    { id: "auth-register", label: "注册", children: [
      { id: "auth-register-pwd", label: "密码注册" }
    ]}
  ]
}
```

## GraphEdge 字段

| 字段 | 必填 | 类型 | 说明 |
| --- | --- | --- | --- |
| `source` | 是 | string | 源节点 id（必须已注册） |
| `target` | 是 | string | 目标节点 id（必须已注册） |
| `type` | 是 | string | 五类之一：`call` / `flow` / `fe-be` / `data` / `module`（见 edge-types.md） |
| `direction` | 是 | string | `directed` 或 `undirected` |
| `label` | 否 | string | 边上的描述文本 |

约束：两端必须为已注册节点、`type` 合法、无自环（`source !== target`）。注册表在
读取时按当前节点集合对账，自动丢弃悬挂边/自环/非法 type 边并记录，因此**对账与加载
顺序无关**。

## 校验门禁（生成后必须通过）

- 节点 `id` 全局唯一。
- 每条边的 `source`/`target` 指向已存在节点。
- `type` 合法、无自环。
- mindMap 深度/数量/单父约束满足。
- 不合规的节点/边丢弃并在报告中列出，不阻断其余数据。
