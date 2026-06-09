#!/usr/bin/env node
/*
 * state.mjs —— wiki 状态文件 (.logic-wiki-state.json) 读写
 *
 * 状态文件记录：上次生成基于的 commit SHA、输出目录、语言、项目列表、
 * 文件↔节点映射 (fileNodeMap)、各节点内容指纹 (nodes[id].lastHash / humanEdited)。
 *
 * 用法：
 *   node state.mjs read   <wikiDir>                  # 打印状态(无则打印 null)
 *   node state.mjs init   <wikiDir> <sha> [lang]     # 初始化状态文件
 *   node state.mjs set-commit <wikiDir> <sha>        # 推进 lastCommit
 *   node state.mjs path   <wikiDir>                  # 打印状态文件绝对路径
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";

const STATE_FILE = ".logic-wiki-state.json";
const statePath = (wikiDir) => join(resolve(wikiDir), STATE_FILE);

export function readState(wikiDir) {
  const p = statePath(wikiDir);
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, "utf8"));
}

export function writeState(wikiDir, state) {
  const p = statePath(wikiDir);
  writeFileSync(p, JSON.stringify(state, null, 2) + "\n", "utf8");
  return p;
}

export function initState(wikiDir, sha, lang = "zh") {
  const state = {
    version: 1,
    skillVersion: "1.0.0",
    lastCommit: sha || null,
    generatedAt: new Date().toISOString(),
    outputDir: resolve(wikiDir),
    language: lang,
    projects: [],
    fileNodeMap: {},
    nodes: {},
  };
  writeState(wikiDir, state);
  return state;
}

function main() {
  const [cmd, wikiDir, a, b] = process.argv.slice(2);
  if (!cmd || !wikiDir) {
    console.error("用法: node state.mjs <read|init|set-commit|path> <wikiDir> [args]");
    process.exit(1);
  }
  switch (cmd) {
    case "read":
      console.log(JSON.stringify(readState(wikiDir)));
      break;
    case "init":
      console.log(JSON.stringify(initState(wikiDir, a, b || "zh"), null, 2));
      break;
    case "set-commit": {
      const s = readState(wikiDir);
      if (!s) { console.error("状态文件不存在"); process.exit(2); }
      s.lastCommit = a;
      s.generatedAt = new Date().toISOString();
      writeState(wikiDir, s);
      console.log("ok");
      break;
    }
    case "path":
      console.log(statePath(wikiDir));
      break;
    default:
      console.error("未知命令: " + cmd);
      process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
