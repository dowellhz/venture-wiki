"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  collectCoverageRequirements,
  createMeetingSumPdfCoverageService,
  normalizeCoverageText
} = require("../meeting-sum/meeting-sum-pdf-coverage-service.js");

function reportFixture() {
  return {
    sections: {
      snapshot: [{ text: "公司专注于持续学习。" }]
    },
    materialDigest: {
      items: [{
        page: 7,
        text: `长会议内容开始。${"需要完整保留的讨论。".repeat(12)}长会议内容结束。`
      }]
    }
  };
}

test("meeting-sum PDF coverage checks both ends of long section items", () => {
  const report = reportFixture();
  report.sections.snapshot[0].text = `公司概要开始。${"需要完整保留的公司信息。".repeat(12)}公司概要结束。`;
  const requirements = collectCoverageRequirements(report);

  assert.equal(requirements.length, 1);
  assert.equal(requirements[0].anchors.length, 2);
  assert.match(requirements[0].anchors[0], /^公司概要开始/);
  assert.match(requirements[0].anchors[1], /公司概要结束$/);
  assert.equal(normalizeCoverageText(" CPO / IPL，0.3 秒 "), "cpoipl03秒");
});

test("meeting-sum PDF coverage accepts complete rendered content", async () => {
  const report = reportFixture();
  const service = createMeetingSumPdfCoverageService({
    pdfTextExtractor: async () => ({
      ok: true,
      pageCount: 2,
      pages: [{ page: 1, text: "公司专注于持续学习。" }, { page: 2, text: report.materialDigest.items[0].text }],
      markdown: `公司专注于持续学习。\n${report.materialDigest.items[0].text}`
    })
  });

  const result = await service.inspect({ buffer: Buffer.from("%PDF"), report });

  assert.equal(result.ok, true);
  assert.equal(result.checkedCount, 1);
  assert.equal(result.pageCount, 2);
});

test("meeting-sum PDF coverage evaluates the rendered text after internal markers are removed", async () => {
  const report = {
    sections: {
      strategy: [{
        text: "公司计划扩大国产芯片适配范围（claim-019, claim-020），并完善生态合作。"
      }]
    }
  };
  const service = createMeetingSumPdfCoverageService({
    pdfTextExtractor: async () => ({
      ok: true,
      pageCount: 1,
      pages: [{ page: 1, text: "公司计划扩大国产芯片适配范围，并完善生态合作。" }],
      markdown: "公司计划扩大国产芯片适配范围，并完善生态合作。"
    })
  });

  const result = await service.inspect({ buffer: Buffer.from("%PDF"), report });

  assert.equal(result.ok, true);
  assert.equal(result.checkedCount, 1);
});

test("meeting-sum PDF coverage blocks blank rendered pages", async () => {
  const report = reportFixture();
  const service = createMeetingSumPdfCoverageService({
    pdfTextExtractor: async () => ({
      ok: true,
      pageCount: 2,
      pages: [{ page: 1, text: "公司专注于持续学习。" }, { page: 2, text: "" }],
      markdown: `公司专注于持续学习。\n${report.materialDigest.items[0].text.slice(0, 40)}`
    })
  });

  const result = await service.inspect({ buffer: Buffer.from("%PDF"), report });

  assert.equal(result.ok, false);
  assert.match(result.error, /空白页：2/);
});

test("meeting-sum PDF coverage fails closed when rendered text cannot be extracted", async () => {
  const service = createMeetingSumPdfCoverageService({
    pdfTextExtractor: async () => ({ ok: false, error: "PDF parser unavailable" })
  });

  const result = await service.inspect({
    buffer: Buffer.from("%PDF"),
    report: reportFixture()
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "PDF parser unavailable");
});

test("meeting-sum PDF coverage supplies a stable extraction failure", async () => {
  const service = createMeetingSumPdfCoverageService({
    pdfTextExtractor: async () => ({ ok: false })
  });

  const result = await service.inspect({ buffer: Buffer.from("%PDF") });

  assert.equal(result.ok, false);
  assert.equal(result.error, "生成后的 PDF 无法执行文本覆盖检查");
});

test("meeting-sum PDF coverage reports missing content without requiring a blank page", async () => {
  const service = createMeetingSumPdfCoverageService({
    pdfTextExtractor: async () => ({
      ok: true,
      pageCount: 1,
      pages: [{ page: 1, text: "其他报告内容" }],
      markdown: "其他报告内容"
    })
  });

  const result = await service.inspect({
    buffer: Buffer.from("%PDF"),
    report: reportFixture()
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /栏目 snapshot 第 1 条/);
  assert.doesNotMatch(result.error, /空白页/);
});

test("meeting-sum PDF coverage handles empty optional collections", async () => {
  const service = createMeetingSumPdfCoverageService({
    pdfTextExtractor: async () => ({
      ok: true,
      pages: [{ page: 1, text: "只有封面" }],
      markdown: "只有封面"
    })
  });

  const result = await service.inspect({
    buffer: Buffer.from("%PDF"),
    report: {
      sections: { snapshot: null },
      materialDigest: { items: [{ page: 0, text: "" }] }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.checkedCount, 0);
  assert.equal(result.pageCount, 1);
});

test("meeting-sum PDF coverage does not require stored raw meeting digest items in the rendered PDF", async () => {
  const requirements = collectCoverageRequirements({
    sections: {},
    materialDigest: {
      items: [{
        page: 8,
        fallback: true,
        text: "• 文字记录\u0001 ◦ 国产大模型推理引擎技术及商业化讨论\u0001"
      }]
    }
  });

  assert.deepEqual(requirements, []);
});

test("meeting-sum PDF coverage accepts a report without optional sections or digest", async () => {
  const service = createMeetingSumPdfCoverageService({
    pdfTextExtractor: async () => ({
      ok: true,
      markdown: "",
      pages: []
    })
  });

  const result = await service.inspect({ buffer: Buffer.from("%PDF"), report: {} });

  assert.equal(result.ok, true);
  assert.equal(result.checkedCount, 0);
  assert.equal(result.pageCount, 0);
});
