# logic-wiki-generator

为任意代码项目生成或更新一套「知识图谱 + wiki 词条」的纯静态可视化平台（项目逻辑可视化）。

已存在则按 git 提交记录增量更新；不存在则新建。产物可 `file://` 直接打开、无需构建。

![License](https://img.shields.io/badge/license-MIT-blue.svg)

## 效果

生成的可视化平台包含：

- **全局知识图谱**：以 Cytoscape.js 渲染，项目=复合节点团，团内是功能/页面节点，团间是关系边
- **Wiki 词条面板**：右侧滑出，展示职责、代码位置、内部思维导图、变更时间线
- **五类关系边**：调用(call)、业务流(flow)、前后端对应(fe-be)、数据共享(data)、模块归属(module)
- **增量更新**：基于 git 提交记录，只重分析受影响的节点，智能合并人工修改

## 快速开始

### 前置依赖

- **Node.js 18+**（运行 `scripts/*.mjs`）
- 目标项目为 git 仓库时支持增量更新（否则降级为全量创建）

### 安装为 AI Agent 全局技能

#### 方式 A：命令行安装（推荐）

```bash
npx skills add ./logic-wiki-generator --skill logic-wiki-generator -g -a '*' -y --copy
```

#### 方式 B：手动复制

把整个 `logic-wiki-generator/` 目录复制到对应 agent 的技能目录：

| Agent | 全局技能目录 |
| --- | --- |
| Trae | `~/.trae-cn/skills/logic-wiki-generator/` |
| Kiro | `~/.kiro/skills/logic-wiki-generator/` |
| Claude Code | `~/.claude/skills/logic-wiki-generator/` |
| Cursor | `~/.cursor/skills/logic-wiki-generator/` |
| 通用 | `~/.agents/skills/logic-wiki-generator/` |

例如：

```bash
mkdir -p ~/.trae-cn/skills
cp -R ./logic-wiki-generator ~/.trae-cn/skills/logic-wiki-generator
```

### 使用

在任意项目里，用自然语言让 agent 触发：

- "给这个项目做一个逻辑可视化平台 / 逻辑 wiki / 知识图谱"
- "把项目功能、页面和模块关系画成可交互图谱"
- "根据最新提交更新这个项目的逻辑 wiki"

默认输出到 `<项目根>/docs/logic-wiki/`（可指定其它目录）。

### 预览

```bash
cd <项目根>/docs/logic-wiki
python3 -m http.server 8000
# 或直接用浏览器 file:// 打开 index.html
```

## 项目结构

```
logic-wiki-generator/
├── SKILL.md                # 主指令：创建/更新双路径 + 检查点
├── INSTALL.md              # 安装说明
├── assets/shell/           # 通用 SPA 外壳
│   ├── index.html          # 入口页面
│   ├── src/
│   │   ├── app.js          # 应用主入口
│   │   ├── core/           # 核心模块（数据加载/路由/事件总线/校验）
│   │   ├── render/         # 渲染模块（图谱/思维导图/视口）
│   │   └── views/          # 视图模块（图谱视图/wiki视图/错误视图）
│   ├── styles/             # 样式
│   ├── vendor/             # 第三方库（Cytoscape.js）
│   └── data/
│       ├── manifest.js     # 数据清单模板
│       └── graph/          # 数据文件目录
├── scripts/                # 确定性脚本（Node 18+）
│   ├── scaffold.mjs        # 部署外壳 + 填充标题
│   ├── scan-skeleton.mjs   # 骨架扫描：项目/节点候选
│   ├── git-delta.mjs       # 两提交间变更文件
│   ├── map-files-to-nodes.mjs  # 变更文件 → 受影响节点
│   └── state.mjs           # 状态文件读写
└── references/             # 参考文档
    ├── data-model.md       # GraphNode/GraphEdge/mindMap 字段与校验
    ├── edge-types.md       # 五类边定义与判定优先级
    └── analysis-playbook.md # 语义分析与智能合并指引
```

## 工作方式

本项目采用**脚本 + Agent 混合驱动**：

- **脚本（确定性）**：部署外壳、骨架扫描、git 增量、文件↔节点映射、状态读写
- **Agent（语义）**：在骨架上补职责/代码位置/思维导图、判定关系、更新时智能合并

### 创建路径

1. 部署 SPA 外壳到输出目录
2. 骨架扫描，产出节点候选
3. **检查点**：与用户确认节点候选清单
4. 语义分析，补全节点详情和关系边
5. 产出自注册数据文件并校验
6. 写状态文件

### 更新路径

1. 读取状态文件，计算 git 变更
2. 定位受影响节点
3. 只重分析受影响节点
4. **智能合并**：保留人工修改，代码事实型字段用新结果更新，叙述型字段尽量保留
5. 更新数据文件和状态

## 数据模型

### 节点（GraphNode）

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 全局唯一，形如 `<project>:<slug>` |
| `project` | 是 | 所属项目标识 |
| `kind` | 是 | `feature`（后端功能）或 `page`（前端页面） |
| `name` | 是 | 节点名称 |
| `summary` | 是 | 一句话职责 |
| `status` | 是 | 状态（稳定/开发中/废弃） |
| `description` | 否 | 详细描述 |
| `codeRefs` | 否 | 真实代码位置 |
| `mindMap` | 否 | 节点内部思维导图 |

### 边（GraphEdge）

| 类型 | 含义 | 方向 |
| --- | --- | --- |
| `call` | 调用/依赖 | directed |
| `flow` | 业务流上下游 | directed |
| `fe-be` | 前后端对应 | directed |
| `data` | 数据/领域共享 | undirected |
| `module` | 同模块归属 | undirected |

## 适用范围

- 优先支持**主流 Web 全栈**（Java/Spring 等后端 + React/Vue 等前端），完整支持五类边
- 其它语言/类型"尽力而为"产出骨架
- 非 git 仓库 → 更新不可用，降级为创建

## License

[MIT](LICENSE)
