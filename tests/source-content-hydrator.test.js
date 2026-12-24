const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createSourceContentStore } = require("../storage/source/source-content-store.js");
const { hydrateSourceContent, hydrateSourcesContent } = require("../storage/source/source-content-hydrator.js");

test("source content hydrator restores externalized source text", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-source-hydrator-"));
  const store = createSourceContentStore({ dataDir: dir });
  const parsed = await store.writeContent("source_1", "parsedText.txt", "完整解析正文".repeat(200));
  const markdown = await store.writeContent("source_1", "extractedMarkdown.md", "# 完整 Markdown\n\n正文");
  const rawText = await store.writeContent("source_1", "public-pages/page-01/rawText.txt", "完整网页正文".repeat(200));
  const rawMarkdown = await store.writeContent("source_1", "public-pages/page-01/rawMarkdown.md", "## 完整网页 Markdown");

  const source = await hydrateSourceContent({
    id: "source_1",
    parsedText: "预览",
    parsedTextRef: parsed.ref,
    extractedMarkdown: "预览",
    extractedMarkdownRef: markdown.ref,
    publicPages: [{
      rawText: "预览",
      rawTextRef: rawText.ref,
      rawMarkdown: "预览",
      rawMarkdownRef: rawMarkdown.ref
    }]
  }, store);

  assert.match(source.parsedText, /^完整解析正文/);
  assert.equal(source.extractedMarkdown, "# 完整 Markdown\n\n正文");
  assert.match(source.publicPages[0].rawText, /^完整网页正文/);
  assert.equal(source.publicPages[0].rawMarkdown, "## 完整网页 Markdown");
  assert.equal(source.parsedTextHydrated, true);
  assert.equal(source.publicPages[0].rawTextHydrated, true);
});

test("source content hydrator keeps previews when external content is missing", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-source-hydrator-missing-"));
  const store = createSourceContentStore({ dataDir: dir });
  const source = await hydrateSourcesContent([{
    id: "source_1",
    parsedText: "预览正文",
    parsedTextRef: "objects/sources/source_1/missing.txt"
  }], store);

  assert.equal(source[0].parsedText, "预览正文");
  assert.match(source[0].parsedTextHydrateError, /ENOENT|no such file/i);
});
