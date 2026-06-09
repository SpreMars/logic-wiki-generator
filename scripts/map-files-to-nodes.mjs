#!/usr/bin/env node
/*
 * map-files-to-nodes.mjs —— 把变更文件清单映射到受影响节点（更新路径定位用）
 *
 * 用法：
 *   node map-files-to-nodes.mjs <wikiDir> <deltaJsonPath>
 *   （deltaJsonPath 为 git-delta.mjs 的输出文件；传 "-" 表示从 stdin 读）
 *
 * 依据状态文件的 fileNodeMap 将变更文件映射到节点 id：
 *   - affectedNodes: 命中映射的受影响节点
 *   - addedFiles:    新增(A)且无映射的文件（候选新节点，交 agent 判断）
 *   - removedFiles:  删除(D)的文件 + 其曾映射的节点（候选移除，待用户确认）
 *   - unmappedFiles: 修改/重命名但无映射的文件（兜底：交 agent 按所属目录复查）
 */
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { readState } from "./state.mjs";

function readDelta(p) {
  const raw = p === "-" ? readFileSync(0, "utf8") : readFileSync(resolve(p), "utf8");
  return JSON.parse(raw);
}

function main() {
  const [wikiDir, deltaPath] = process.argv.slice(2);
  if (!wikiDir || !deltaPath) {
    console.error("用法: node map-files-to-nodes.mjs <wikiDir> <deltaJsonPath|->");
    process.exit(1);
  }
  const state = readState(wikiDir);
  if (!state) { console.error("状态文件不存在，无法增量映射"); process.exit(2); }
  const delta = readDelta(deltaPath);
  if (delta.error) { console.log(JSON.stringify({ error: delta.error })); process.exit(0); }

  const map = state.fileNodeMap || {};
  const affected = new Set();
  const addedFiles = [];
  const removedFiles = [];
  const unmappedFiles = [];

  for (const f of delta.files || []) {
    const hit = map[f.path] || (f.oldPath ? map[f.oldPath] : null);
    if (f.status === "A") {
      if (hit) hit.forEach((n) => affected.add(n));
      else addedFiles.push(f.path);
    } else if (f.status === "D") {
      if (hit) removedFiles.push({ path: f.path, nodes: hit });
      else unmappedFiles.push(f.path);
    } else {
      if (hit) hit.forEach((n) => affected.add(n));
      else unmappedFiles.push(f.path);
    }
  }

  console.log(JSON.stringify({
    affectedNodes: [...affected],
    addedFiles,
    removedFiles,
    unmappedFiles,
  }, null, 2));
}

main();
