const test = require("node:test");
const assert = require("node:assert/strict");
const {
  inspectPdfTextQuality,
  meaningfulText
} = require("../ingest/material/pdf-text-quality-service.js");

test("PDF text quality routes repeated cross-page watermarks to OCR", () => {
  const pages = Array.from({ length: 15 }, (_, index) => ({
    page: index + 1,
    text: "水印章"
  }));
  const result = inspectPdfTextQuality({ pages, pageCount: 15 });

  assert.equal(result.ok, false);
  assert.equal(result.requiresOcr, true);
  assert.match(result.reason, /重复短文本/);
  assert.equal(result.totalTextChars, 45);
  assert.equal(result.repeatedPageCount, 15);
  assert.deepEqual(result.targetPages, Array.from({ length: 15 }, (_, index) => index + 1));
});

test("PDF text quality accepts a useful selectable text layer", () => {
  const pages = [
    { page: 1, text: "公司围绕肿瘤免疫治疗研发新型抗体药物，并持续推进临床前验证。".repeat(3) },
    { page: 2, text: "团队披露了研发计划、融资用途、里程碑以及后续临床开发安排。".repeat(3) }
  ];
  const result = inspectPdfTextQuality({ pages, pageCount: 2 });

  assert.equal(result.ok, true);
  assert.equal(result.requiresOcr, false);
  assert.deepEqual(result.targetPages, []);
  assert.ok(result.totalTextChars >= 120);
});

test("meaningfulText removes layout whitespace before applying thresholds", () => {
  assert.equal(meaningfulText(" 水  印\n章\u200B "), "水印章");
});
