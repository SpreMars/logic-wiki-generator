#!/usr/bin/env node
/*
 * scan-skeleton.mjs —— 项目骨架扫描（确定性，Web 全栈优先）
 *
 * 用法：
 *   node scan-skeleton.mjs <projectRoot> [--out skeleton.json]
 *
 * 产出 skeleton.json（作为 agent 语义分析的锚点，非最终数据）：
 *   {
 *     projects: [{ id, type, root }],            // 识别出的子项目/服务
 *     nodes:    [{ id, project, kind, name, files:[...] }],  // 节点候选
 *     edges:    [{ source, target, type }]       // 仅最确定的 module 边（同目录归属）
 *   }
 *
 * 说明：这是“尽力而为”的骨架。后端 feature 取自 *Controller，前端 page 取自
 *   pages/views/screens 目录或路由文件。语义（职责/精确关系/思维导图）由 agent 在此之上补全。
 */
import { readdirSync, statSync, existsSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve, basename, relative, extname } from "node:path";

const IGNORE = new Set(["node_modules", ".git", "dist", "build", "vendor", ".next", "out", "coverage", "target", "__pycache__", ".idea", ".vscode"]);

function walk(dir, root, acc, depth = 0) {
  if (depth > 12) return;
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    if (IGNORE.has(name) || name.startsWith(".")) continue;
    const full = join(dir, name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) walk(full, root, acc, depth + 1);
    else acc.push(relative(root, full));
  }
}

function slug(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "node";
}

// 识别子项目：含 package.json / pom.xml / build.gradle / requirements.txt 的目录
function detectProjects(root) {
  const markers = ["package.json", "pom.xml", "build.gradle", "build.gradle.kts", "requirements.txt", "pyproject.toml", "go.mod"];
  const projects = [];
  function scan(dir, depth) {
    if (depth > 3) return;
    let entries;
    try { entries = readdirSync(dir); } catch { return; }
    const hasMarker = markers.find((m) => existsSync(join(dir, m)));
    if (hasMarker) {
      projects.push({ id: slug(basename(dir) === "." ? basename(root) : basename(dir)), root: dir, marker: hasMarker });
      return; // 不再深入该项目内部找子项目
    }
    for (const name of entries) {
      if (IGNORE.has(name) || name.startsWith(".")) continue;
      const full = join(dir, name);
      try { if (statSync(full).isDirectory()) scan(full, depth + 1); } catch {}
    }
  }
  scan(root, 0);
  if (projects.length === 0) projects.push({ id: slug(basename(root)), root, marker: null });
  return projects;
}

function projectType(marker) {
  if (!marker) return "unknown";
  if (marker.startsWith("pom") || marker.startsWith("build.gradle")) return "java-backend";
  if (marker === "package.json") return "node-or-frontend";
  if (marker.startsWith("requirements") || marker === "pyproject.toml") return "python";
  if (marker === "go.mod") return "go";
  return "unknown";
}

function main() {
  const args = process.argv.slice(2);
  const root = resolve(args[0] || ".");
  const outIdx = args.indexOf("--out");
  const outPath = outIdx >= 0 ? args[outIdx + 1] : null;

  const projects = detectProjects(root).map((p) => ({ ...p, type: projectType(p.marker) }));
  const nodes = [];
  const edges = [];

  for (const proj of projects) {
    const files = [];
    walk(proj.root, proj.root, files);

    // 后端 feature：*Controller.(java|kt) → 取类名前缀
    for (const f of files) {
      const b = basename(f);
      const m = b.match(/^(.+?)Controller\.(java|kt)$/);
      if (m) {
        nodes.push({ id: `${proj.id}:${slug(m[1])}`, project: proj.id, kind: "feature", name: m[1], files: [join(relative(root, proj.root), f)] });
      }
    }

    // 前端 page：pages/views/screens 目录下的组件文件，或路由文件
    const pageDirRe = /(^|\/)(pages|views|screens)\//i;
    for (const f of files) {
      const ext = extname(f);
      if (![".tsx", ".jsx", ".vue", ".ts", ".js"].includes(ext)) continue;
      if (pageDirRe.test(f)) {
        const nm = basename(f, ext);
        if (/^(index|router|routes|constants|types|utils|hooks)$/i.test(nm)) continue;
        nodes.push({ id: `${proj.id}:${slug(nm)}`, project: proj.id, kind: "page", name: nm, files: [join(relative(root, proj.root), f)] });
      }
    }
  }

  // 去重（同 id 合并 files）
  const byId = new Map();
  for (const n of nodes) {
    if (byId.has(n.id)) byId.get(n.id).files.push(...n.files);
    else byId.set(n.id, n);
  }
  const finalNodes = [...byId.values()];

  const skeleton = {
    generatedAt: new Date().toISOString(),
    root,
    projects: projects.map(({ id, type, root: r }) => ({ id, type, root: relative(root, r) || "." })),
    nodes: finalNodes,
    edges,
    note: "骨架候选，需 agent 语义补全职责/codeRefs/思维导图与五类关系边",
  };

  const json = JSON.stringify(skeleton, null, 2);
  if (outPath) { writeFileSync(resolve(outPath), json + "\n", "utf8"); console.error(`已写出 ${outPath}：${finalNodes.length} 个节点候选, ${projects.length} 个项目`); }
  else console.log(json);
}

main();
