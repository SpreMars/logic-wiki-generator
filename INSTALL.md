# 安装说明 · logic-wiki-generator

本技能为「项目逻辑可视化」生成器：在任意项目运行即可生成/更新一套知识图谱 + wiki 词条的纯静态平台。
拿到本 zip 后，**解压 → 放进对应 agent 的技能目录 → 即可使用**。无需联网下载，外壳自带本地 Cytoscape.js。

## 0. 前置依赖

- **Node.js 18+**（运行 `scripts/*.mjs`，确定性子任务）。检查：`node --version`
- 目标项目是 **git 仓库** 时支持增量更新（否则降级为全量创建）。
- 预览产物：`python3 -m http.server` 或直接用浏览器 `file://` 打开生成的 `index.html`。

## 1. 解压

```bash
unzip logic-wiki-generator.zip
# 解压后得到目录：logic-wiki-generator/
```

## 2. 安装到你的 agent（任选其一）

### 方式 A：命令行一键安装为全局技能（推荐）

```bash
npx -y skills add ./logic-wiki-generator --skill logic-wiki-generator -g -a '*' -y --copy
```

> `-g` 全局、`-a '*'` 装到所有已识别 agent、`--copy` 复制文件（不软链）。
> 日志若出现 "PromptScript does not support global skill installation" 可忽略——仅该 agent 不支持全局安装，其余成功。

### 方式 B：手动复制到对应 agent 的技能目录

把解压出的整个 `logic-wiki-generator/` 目录复制到对应位置：

| Agent | 全局技能目录 |
| --- | --- |
| Kiro | `~/.kiro/skills/logic-wiki-generator/` |
| Claude Code | `~/.claude/skills/logic-wiki-generator/` |
| Cursor | `~/.cursor/skills/logic-wiki-generator/` |
| 通用 | `~/.agents/skills/logic-wiki-generator/` |

例如 Kiro：

```bash
mkdir -p ~/.kiro/skills
cp -R ./logic-wiki-generator ~/.kiro/skills/logic-wiki-generator
```

> 安装后如技能列表未刷新，重新加载窗口 / 重启 agent 即可看到。

## 3. 使用

在任意项目里，用自然语言让 agent 触发：

- “给这个项目做一个逻辑可视化平台 / 逻辑 wiki / 知识图谱”
- “把项目功能、页面和模块关系画成可交互图谱”
- “根据最新提交更新这个项目的逻辑 wiki”

默认输出到 `<项目根>/docs/logic-wiki/`（可指定其它目录）。已存在则按 git 提交增量更新，不存在则新建。

## 4. 验证安装

```bash
# 确认技能文件就位
ls <技能目录>/logic-wiki-generator/SKILL.md
# 试跑骨架扫描（确定性脚本，应输出 JSON）
node <技能目录>/logic-wiki-generator/scripts/scan-skeleton.mjs <某个项目根>
```

## 5. 卸载

删除对应技能目录即可，例如 `rm -rf ~/.kiro/skills/logic-wiki-generator`。
