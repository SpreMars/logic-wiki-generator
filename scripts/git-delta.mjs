#!/usr/bin/env node
/*
 * git-delta.mjs —— 计算两个提交之间的变更文件清单（更新路径用）
 *
 * 用法：
 *   node git-delta.mjs <repoRoot> <lastSha> [headSha]
 *
 * 输出 JSON：{ from, to, files: [{ status, path, oldPath? }] }
 *   status: A(新增) M(修改) D(删除) R(重命名) 等 git --name-status 状态码首字母。
 * 若 lastSha 为空/无效或非 git 仓库，输出 { error } 供调用方降级为全量创建。
 */
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

function git(repo, args) {
  return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
}

function main() {
  const [repoRootArg, lastSha, headShaArg] = process.argv.slice(2);
  if (!repoRootArg || !lastSha) {
    console.error("用法: node git-delta.mjs <repoRoot> <lastSha> [headSha]");
    process.exit(1);
  }
  const repo = resolve(repoRootArg);
  const head = headShaArg || "HEAD";
  let out;
  try {
    out = git(repo, ["diff", "--name-status", "-M", `${lastSha}..${head}`]);
  } catch (e) {
    console.log(JSON.stringify({ error: String(e.message || e).trim() }));
    process.exit(0);
  }
  const files = [];
  for (const line of out.split("\n")) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const status = parts[0][0];
    if (status === "R" && parts.length >= 3) {
      files.push({ status: "R", oldPath: parts[1], path: parts[2] });
    } else {
      files.push({ status, path: parts[1] });
    }
  }
  let to = head;
  try { to = git(repo, ["rev-parse", head]).trim(); } catch {}
  console.log(JSON.stringify({ from: lastSha, to, files }, null, 2));
}

main();
