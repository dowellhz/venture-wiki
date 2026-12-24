const { assertTextFragment } = require("./helpers/text-assertions.js");
const assert = require("node:assert/strict");
const test = require("node:test");

const { createEntryWorkflowSourceUtils } = require("../entry/entry-workflow-source-utils.js");

function createUtils() {
  return createEntryWorkflowSourceUtils({
    cleanText: (text) => String(text).replace(/dirty/g, "clean"),
    cleanPublicPageText: (text) => String(text).replace(/noise/g, "").trim(),
    minParsedTextLength: 20
  });
}

test("entry workflow source normalizer handles empty and uploaded markdown sources", () => {
  const utils = createUtils();
  assert.equal(utils.normalizeRegenerateSource(null), null);
  const source = {
    type: "上传文件",
    summary: "当前文件未解析到正文",
    uploadedFile: { markdown: "# Page 1\n# Acme\ndirty source content with enough detail" }
  };
  assert.equal(utils.normalizeRegenerateSource(source), source);
  assert.match(source.parsedText, /dirty source/);
  assert.equal(source.extractedMarkdown, source.parsedText);
  assert.match(source.summary, /^Acme/);
  assert.equal(source.uploadedFile.text, source.parsedText);
  assert.equal(source.uploadedFile.markdown, source.parsedText);
  assert.equal(source.uploadedFile.dataBase64, "");
});

test("entry workflow source normalizer preserves existing fields and non-upload markdown", () => {
  const utils = createUtils();
  const source = {
    type: "网页",
    parsedText: "parsed body",
    extractedMarkdown: "existing markdown",
    summary: "existing summary",
    uploadedFile: { text: "text", markdown: "markdown", dataBase64: "abc" }
  };
  utils.normalizeRegenerateSource(source);
  assert.equal(source.extractedMarkdown, "existing markdown");
  assert.equal(source.summary, "existing summary");
  assert.deepEqual(source.uploadedFile, { text: "text", markdown: "markdown", dataBase64: "abc" });
});

test("entry workflow source cleaner sanitizes nested pages and verification state", () => {
  const utils = createUtils();
  const sources = [{
    summary: "noise summary with enough usable content for verification",
    parsedText: "noise parsed text with enough usable content",
    extractedMarkdown: "noise extracted markdown with enough content",
    requireSourceVerification: true,
    publicPages: [{
      rawText: "short noise",
      rawMarkdown: "noise markdown body with enough useful content",
      text: "noise display text",
      markdown: "noise display markdown",
      searchSummary: "fallback"
    }]
  }, {
    verified: "人工确认通过",
    requireSourceVerification: true,
    publicPages: [{ rawText: "tiny", searchSummary: "summary" }]
  }];
  const result = utils.cleanDraftSources(sources);
  assert.equal(result.changed, true);
  assert.equal(sources[0].requireSourceVerification, undefined);
  assert.equal(sources[0].verified, "已自动清洗，待更新确认");
  assert.equal(sources[0].publicPages[0].rawText, "");
  assert.equal(sources[1].verified, "人工确认通过");
  assert.equal(sources[1].requireSourceVerification, true);
});

test("entry workflow source cleaner reports unchanged empty collections", () => {
  assert.deepEqual(createUtils().cleanDraftSources(undefined), { changed: false });
});

test("entry workflow source helpers detect pending files and first URLs", () => {
  const utils = createUtils();
  assert.equal(utils.hasPendingUploadedFile({ pendingExtraction: true, uploadedFile: { dataBase64: "abc" } }), true);
  assert.equal(utils.hasPendingUploadedFile({ pendingExtraction: true, uploadedFile: { stagedPath: "/tmp/a" } }), true);
  assert.equal(utils.hasPendingUploadedFile({ pendingExtraction: true, stagedPath: "/tmp/a" }), true);
  assert.equal(utils.hasPendingUploadedFile({ pendingExtraction: false, stagedPath: "/tmp/a" }), false);
  assert.equal(utils.firstSourceUrl({ path: "https://direct.example/a" }), "https://direct.example/a");
  assert.equal(utils.firstSourceUrl({ path: "/tmp/a", publicPages: [{ url: "bad" }, { url: "https://page.example/a" }] }), "https://page.example/a");
  assert.equal(utils.firstSourceUrl(), "");
});

test("entry workflow mismatch detection ignores non-companies matching names and exchange boilerplate", () => {
  const utils = createUtils();
  assert.equal(utils.detectCompanyMismatch("Beta有限责任公司", { type: "人物", title: "Acme" }), "");
  assert.equal(utils.detectCompanyMismatch("Acme有限公司发布材料", { type: "公司", title: "Acme有限公司" }), "");
  assert.equal(utils.detectCompanyMismatch("香港交易及結算有限公司公告", { type: "公司", title: "Acme有限公司" }), "");
  assert.equal(utils.detectCompanyMismatch("document", { type: "公司", title: "" }), "");
});

test("entry workflow mismatch detection blocks a different company document", () => {
  const message = createUtils().detectCompanyMismatch(
    "本报告由   Beta科技有限责任公司 发布，介绍其业务情况。",
    { type: "公司", title: "Acme智能有限公司", aliases: ["Acme智能"] }
  );
  assert.match(message, /Beta科技有限责任公司/);
  assert.match(message, /Acme智能有限公司/);
});

test("entry workflow mismatch detection keeps domain brands distinct from prefix companies", () => {
  const message = createUtils().detectCompanyMismatch(
    "本报告由 SuperPlane有限公司 发布，介绍其业务情况。",
    { type: "公司", title: "Super.com", companyAliases: [] }
  );

  assert.match(message, /SuperPlane有限公司/);
  assertTextFragment(message, "Super.com");
});
