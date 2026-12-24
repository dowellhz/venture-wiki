"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  appendFigureSection,
  extractMarkdownFigures,
  isUsefulFigure,
  mirrorRemoteFigures
} = require("../shared/figure-extraction-service.js");

test("figure extraction keeps research figures with caption and source", () => {
  const figures = extractMarkdownFigures([
    "正文。",
    "![模型准确率](https://papers.example.com/assets/figure-2.png)",
    "图 2：不同模型的准确率比较",
    "![Logo](https://papers.example.com/logo.svg)"
  ].join("\n"), {
    sourceUrl: "https://papers.example.com/paper",
    sourceTitle: "Paper"
  });

  assert.equal(figures.length, 1);
  assert.equal(figures[0].caption, "模型准确率");
  assert.equal(figures[0].sourceUrl, "https://papers.example.com/paper");
});

test("remote figures are mirrored to deterministic local assets", async () => {
  const mirrored = await mirrorRemoteFigures([{
    id: "figure-1",
    url: "https://papers.example.com/figure.png",
    caption: "实验结果",
    sourceUrl: "https://papers.example.com/paper"
  }], {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => "image/png" },
      arrayBuffer: async () => Buffer.from("png-bytes")
    })
  });

  assert.equal(mirrored.assets.length, 1);
  assert.match(mirrored.figures[0].url, /^assets\/figures\/[a-f0-9]{16}\.png$/);
  assert.equal(mirrored.figures[0].originalUrl, "https://papers.example.com/figure.png");
  assert.equal(mirrored.assets[0].sourceUrl, "https://papers.example.com/paper");
});

test("figure section renders image and attributable source", () => {
  const report = appendFigureSection("# 摘要\n\n正文", [{
    url: "https://papers.example.com/figure.png",
    caption: "实验结果",
    sourceUrl: "https://papers.example.com/paper",
    sourceTitle: "Original paper",
    page: 3
  }]);

  assert.match(report, /# 研究图表/);
  assert.match(report, /!\[实验结果\]/);
  assert.match(report, /第 3 页/);
});

test("figure extraction handles relative images, nearby captions, duplicates and limits", () => {
  const markdown = [
    "图 1：上一行标题",
    "![](assets/chart-page-4.png \"fallback title\")",
    "![duplicate](assets/chart-page-4.png)",
    "![remote](https://example.test/result.webp)",
    "Figure 3: next line caption",
    "![tracking](https://example.test/tracking.gif)",
    "![bad](data:image/png;base64,x)",
    "![bad](https://example.test/file.pdf)"
  ].join("\n");
  const figures = extractMarkdownFigures(markdown, { allowRelative: true, limit: 2, sourceUrl: " source ", sourceTitle: " title " });
  assert.equal(figures.length, 2);
  assert.equal(figures[0].url, "assets/chart-page-4.png");
  assert.equal(figures[0].caption, "fallback title");
  assert.equal(figures[0].page, 4);
  assert.equal(figures[1].caption, "remote");
  assert.equal(figures[1].sourceUrl, "source");
  assert.deepEqual(extractMarkdownFigures(null), []);
});

test("figure usefulness validates protocols, tracking names and extensions", () => {
  assert.equal(isUsefulFigure(), false);
  assert.equal(isUsefulFigure({ url: "relative.png" }), false);
  assert.equal(isUsefulFigure({ url: "relative.png" }, { allowRelative: true }), true);
  assert.equal(isUsefulFigure({ url: "javascript:alert.png" }, { allowRelative: true }), false);
  assert.equal(isUsefulFigure({ url: "https://example.test/avatar.jpg" }), false);
  assert.equal(isUsefulFigure({ url: "https://example.test/chart.jpeg?x=1" }), true);
  assert.equal(isUsefulFigure({ url: "https://example.test/chart.svg#x" }), true);
  assert.equal(isUsefulFigure({ url: "https://example.test/chart.bmp" }), false);
});

test("figure section preserves report when no usable figures and fills display defaults", () => {
  assert.equal(appendFigureSection(" report ", [{ url: "logo.png" }]), "report");
  const report = appendFigureSection("", [{ id: "f1", url: "assets/chart.png", caption: "", sourceUrl: "https://source.test", sourceTitle: "", page: null }]);
  assert.match(report, /研究图 1/);
  assert.match(report, /https:\/\/source\.test/);
  assert.doesNotMatch(report, /第 .* 页/);
});

test("remote figure mirroring keeps local and failed images while accepting supported MIME types", async () => {
  const input = [
    { id: "local", url: "assets/local.png" },
    { id: "jpg", url: "https://example.test/a.unknown", caption: "A" },
    { id: "webp", url: "https://example.test/b.webp" },
    { id: "gif", url: "https://example.test/c.gif" },
    { id: "bad", url: "https://example.test/bad.png" },
    { id: "throw", url: "https://example.test/throw.png" }
  ];
  const result = await mirrorRemoteFigures(input, {
    limit: 6,
    timeoutMs: 50,
    maxBytes: 20,
    fetchImpl: async (url) => {
      if (url.includes("throw")) throw new Error("network");
      const mime = url.includes("a.") ? "image/jpeg; charset=binary" : url.includes("b.webp") ? "image/webp" : url.includes("c.gif") ? "image/gif" : "text/html";
      return { ok: !url.includes("bad"), status: url.includes("bad") ? 500 : 200, headers: { get: () => mime }, arrayBuffer: async () => Buffer.from("bytes") };
    }
  });
  assert.equal(result.figures.length, 6);
  assert.equal(result.assets.length, 3);
  assert.equal(result.assets.some(({ mime, filename }) => mime === "image/jpeg" && filename.endsWith(".jpg")), true);
  assert.equal(result.figures.find(({ id }) => id === "local").url, "assets/local.png");
  assert.equal(result.figures.find(({ id }) => id === "bad").url, "https://example.test/bad.png");
  assert.equal(result.figures.find(({ id }) => id === "throw").url, "https://example.test/throw.png");
  assert.deepEqual(await mirrorRemoteFigures(input), { figures: input, assets: [] });
});

test("remote figure mirroring rejects empty and oversized image bodies", async () => {
  let call = 0;
  const figures = [{ url: "https://example.test/empty.png" }, { url: "https://example.test/large.png" }];
  const result = await mirrorRemoteFigures(figures, {
    maxBytes: 2,
    fetchImpl: async () => {
      call += 1;
      return { ok: true, status: 200, headers: { get: () => "image/png" }, arrayBuffer: async () => call === 1 ? Buffer.alloc(0) : Buffer.from("large") };
    }
  });
  assert.deepEqual(result.figures, figures);
  assert.deepEqual(result.assets, []);
});
