/*
 * data/manifest.js —— 数据清单（Manifest）模板
 *
 * 由 logic-wiki-generator 生成/更新：按 nodes / edges 两组登记全部数据文件相对路径，
 * 挂载到全局 GIGVIZ_MANIFEST，供 src/app.js 启动时调用 DataLoader.loadAll 逐文件加载
 *（先 nodes 后 edges）。新增数据文件后，在对应数组里登记其相对路径即可被自动加载。
 *
 * 下面为占位示例，生成器会按实际识别出的项目/数据文件改写本文件。
 */
window.GIGVIZ_MANIFEST = {
  nodes: [
    // "data/graph/<project>.nodes.js",
    // "data/graph/<project>.details.js"
  ],
  edges: [
    // "data/graph/<project>.edges.js",
    // "data/graph/cross-project.edges.js"
  ],
};
