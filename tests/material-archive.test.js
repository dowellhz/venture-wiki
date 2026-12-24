const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, readFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createMaterialArchive, _test } = require("../ingest/material/material-archive.js");

test("material archive pure helpers sanitize paths text dates and MIME types", () => {
  assert.equal(_test.sanitizeAssetPath("../assets\\bad:name?.jpg"), "assets/bad_name_.jpg");
  assert.equal(_test.sanitizeAssetPath("../../"), "");
  assert.equal(_test.sanitizePathSegment(" Acme / AI::: "), "Acme_AI_");
  assert.equal(_test.sanitizePathSegment(""), "未命名");
  assert.equal(_test.normalizeArchiveText("a\r\nb\r"), "a\nb\n");
  assert.equal(_test.normalizeArchiveText(""), "");
  assert.equal(_test.formatDateKey(new Date(2026, 0, 2)), "20260102");
  assert.equal(_test.mimeTypeForAsset("a.jpg"), "image/jpeg");
  assert.equal(_test.mimeTypeForAsset("a.JPEG"), "image/jpeg");
  assert.equal(_test.mimeTypeForAsset("a.gif"), "image/gif");
  assert.equal(_test.mimeTypeForAsset("a.webp"), "image/webp");
  assert.equal(_test.mimeTypeForAsset("a.svg"), "image/svg+xml");
  assert.equal(_test.mimeTypeForAsset("a.unknown"), "image/png");
});

test("material archive rewrites every equivalent asset reference", () => {
  const asset = {
    originalPath: "assets\\fig.png",
    archivePath: "assets/fig.png",
    url: "/data/materials/fig.png"
  };
  const rewritten = _test.rewriteAssetReferences(
    "![a](assets/fig.png) ![b](fig.png) ![c](./assets/fig.png)",
    [asset]
  );
  assert.equal((rewritten.match(/\/data\/materials\/fig\.png/g) || []).length, 3);
  assert.equal(_test.rewriteAssetReferences(null, []), "");
});

test("archiveMaterial saves uploaded image assets and rewrites markdown references", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-archive-test-"));
  const archive = createMaterialArchive({ rootDir });
  const source = {
    id: "src_test",
    title: "星辰天合资料",
    type: "员工上传资料",
    uploader: "test",
    channel: "test",
    createdAt: "2026/6/14 12:00:00",
    fileVersion: "v1"
  };

  const archivePath = await archive.archiveMaterial({
    source,
    companyName: "星辰天合",
    cleanedText: "星辰天合资料",
    material: {
      text: "正文\n\n![Image](assets/picture.png)",
      publicPages: [],
      assets: [{
        path: "assets/picture.png",
        filename: "picture.png",
        mime: "image/png",
        caption: "Figure 1: Revenue growth",
        page: 4,
        figureId: "figure-1",
        dataBase64: "iVBORw0KGgo="
      }]
    }
  });

  const uploaded = await readFile(path.join(archivePath, "uploaded.txt"), "utf8");
  const saved = await readFile(path.join(archivePath, "assets", "picture.png"));

  assert.equal(saved.length, 8);
  assert.match(uploaded, /!\[Image]\(\/data\/materials\/%E6%98%9F%E8%BE%B0%E5%A4%A9%E5%90%88\//);
  assert.equal(source.assets.length, 1);
  assert.equal(source.assets[0].archivePath, "assets/picture.png");
  assert.equal(source.assets[0].caption, "Figure 1: Revenue growth");
  assert.equal(source.assets[0].page, 4);
});

test("archiveMaterial falls back to uploaded markdown when cleaned text is title-only", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-archive-test-"));
  const archive = createMaterialArchive({ rootDir });
  const source = {
    id: "src_test",
    title: "星辰天合 空白入库",
    type: "互联网检索资料",
    uploader: "test",
    channel: "test",
    createdAt: "2026/6/14 12:00:00",
    fileVersion: "v1"
  };
  const uploadedText = "星辰天合是一家面向AI时代的统一数据平台提供商，专注分布式存储。".repeat(20);

  const archivePath = await archive.archiveMaterial({
    source,
    companyName: "星辰天合",
    cleanedText: "星辰天合 空白入库",
    material: {
      text: uploadedText,
      publicPages: [],
      assets: []
    }
  });

  const cleaned = await readFile(path.join(archivePath, "cleaned.txt"), "utf8");
  assert.match(cleaned, /面向AI时代的统一数据平台提供商/);
  assert.doesNotMatch(cleaned, /^星辰天合 空白入库\s*$/);
});

test("material archive writes public page variants and manifest defaults", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-archive-test-"));
  const archive = createMaterialArchive({ rootDir });
  const source = { id: "s-public", title: "Public Source", originalPath: "", rag: null };
  const archivePath = await archive.archiveMaterial({
    source,
    companyName: "",
    cleanedText: "Useful cleaned content about Acme and its enterprise products.".repeat(3),
    material: {
      text: "Uploaded",
      sourcePriority: "web",
      rag: { enabled: true },
      assets: "invalid",
      publicPages: [
        { title: "Markdown", url: "https://one.test", query: "q", intent: "funding", extractionEngine: "reader", extractionQuality: 0.9, rawMarkdown: "# Body" },
        { rawText: "Raw body" },
        { title: "Summary", searchSummary: "summary", searchSnippet: "snippet" },
        { title: "Snippet", searchSnippet: "only snippet" }
      ]
    }
  });
  const manifest = JSON.parse(await readFile(path.join(archivePath, "manifest.json"), "utf8"));
  assert.equal(manifest.companyName, "");
  assert.equal(manifest.sourcePriority, "web");
  assert.deepEqual(manifest.rag, { enabled: true });
  assert.equal(manifest.publicPageCount, 4);
  assert.equal(manifest.assetCount, 0);
  assert.match(await readFile(path.join(archivePath, "public-pages/page-01.md"), "utf8"), /Extractor: reader/);
  assert.match(await readFile(path.join(archivePath, "public-pages/page-02.md"), "utf8"), /# 未命名网页\n\nRaw body/);
  assert.match(await readFile(path.join(archivePath, "public-pages/page-03.md"), "utf8"), /Search summary/);
  assert.match(await readFile(path.join(archivePath, "public-pages/page-04.md"), "utf8"), /Search snippet/);
});

test("material archive filters invalid assets and fills asset metadata", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-archive-test-"));
  const archive = createMaterialArchive({ rootDir });
  const source = { id: "s-assets", title: "Asset Source" };
  await archive.archiveMaterial({
    source,
    material: {
      text: "![x](figure.webp)", publicPages: [], assets: [
        { path: "../", dataBase64: "aQ==" },
        { filename: "empty.png", dataBase64: "" },
        { filename: "figure.webp", dataBase64: "aQ==", caption: " caption ", page: "2", figureId: " fig " },
        { path: "nested/figure.svg", dataBase64: "aQ==", mime: "image/custom", page: 0 }
      ]
    },
    cleanedText: "",
    companyName: "Asset Co"
  });
  assert.equal(source.assets.length, 2);
  assert.equal(source.assets[0].mime, "image/webp");
  assert.equal(source.assets[0].caption, "caption");
  assert.equal(source.assets[0].page, 2);
  assert.equal(source.assets[0].figureId, "fig");
  assert.equal(source.assets[1].mime, "image/custom");
  assert.equal(source.assets[1].page, null);
});

test("material archive reset removes previous archives and recreates root", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-archive-test-"));
  const archive = createMaterialArchive({ rootDir });
  const archivePath = await archive.archiveMaterial({
    source: { id: "s-reset", title: "Reset" },
    material: { text: "body", publicPages: [] },
    companyName: "Reset Co",
    cleanedText: "body"
  });
  await archive.resetArchive();
  await assert.rejects(readFile(path.join(archivePath, "manifest.json")), /ENOENT/);
  const nextPath = await archive.archiveMaterial({
    source: { id: "s-next", title: "Next" }, material: { text: "next" }, companyName: "Next Co", cleanedText: "next"
  });
  assert.match(await readFile(path.join(nextPath, "uploaded.txt"), "utf8"), /next/);
});
