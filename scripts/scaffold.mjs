#!/usr/bin/env node
/*
 * scaffold.mjs —— 将打包的 SPA 外壳复制到目标输出目录，并填充标题占位符
 *
 * 用法：
 *   node scaffold.mjs <shellDir> <outDir> --title "标题" --subtitle "副标题"
 *
 * 行为：递归复制 shellDir 下的 index.html / src / styles / vendor / data 到 outDir，
 *       并把 index.html 中的 {{WIKI_TITLE}} / {{WIKI_SUBTITLE}} 占位符替换为给定值。
 *       已存在的文件默认覆盖外壳代码，但不会触碰 outDir 下 data/graph 内的既有数据文件。
 */
import { cpSync, readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) { opt[argv[i].slice(2)] = argv[++i]; }
    else pos.push(argv[i]);
  }
  return { pos, opt };
}

function main() {
  const { pos, opt } = parseArgs(process.argv.slice(2));
  const [shellDir, outDir] = pos;
  if (!shellDir || !outDir) {
    console.error('用法: node scaffold.mjs <shellDir> <outDir> --title "标题" --subtitle "副标题"');
    process.exit(1);
  }
  const src = resolve(shellDir);
  const dst = resolve(outDir);
  mkdirSync(dst, { recursive: true });

  // 复制外壳代码（index.html / src / styles / vendor）。data 仅在目标不存在时复制模板，
  // 避免覆盖已生成的项目数据。
  for (const item of ["index.html", "src", "styles", "vendor"]) {
    const s = join(src, item);
    if (existsSync(s)) cpSync(s, join(dst, item), { recursive: true });
  }
  const dataSrc = join(src, "data");
  const dataDst = join(dst, "data");
  if (existsSync(dataSrc) && !existsSync(join(dataDst, "manifest.js"))) {
    cpSync(dataSrc, dataDst, { recursive: true });
  } else {
    mkdirSync(join(dataDst, "graph"), { recursive: true });
  }

  // 填充标题占位符
  const indexPath = join(dst, "index.html");
  if (existsSync(indexPath)) {
    let html = readFileSync(indexPath, "utf8");
    html = html.replaceAll("{{WIKI_TITLE}}", opt.title || "项目逻辑可视化平台");
    html = html.replaceAll("{{WIKI_SUBTITLE}}", opt.subtitle || "全局知识图谱与 wiki 词条");
    writeFileSync(indexPath, html, "utf8");
  }
  console.log("外壳已部署到: " + dst);
}

main();
