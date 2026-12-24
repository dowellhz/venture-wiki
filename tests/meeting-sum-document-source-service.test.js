"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  createMeetingSumDocumentSourceService,
  parsePageHeadings
} = require("../meeting-sum/meeting-sum-document-source-service.js");

test("meeting-sum document source preserves PDF page references", async () => {
  let extractionPayload = null;
  const service = createMeetingSumDocumentSourceService({
    documentExtractionService: {
      extractFile: async (payload) => {
        extractionPayload = payload;
        return Result.ok({
          engine: "mock-pdf",
          markdown: "正文".repeat(120),
          pageCount: 2,
          pages: [
            { page: 1, text: "第一页".repeat(60) },
            { page: 2, text: "第二页".repeat(60) }
          ]
        });
      }
    },
    now: () => "2026-07-29T00:00:00.000Z"
  });
  const result = await service.extract({
    filename: "会议纪要.pdf",
    mime: "application/pdf",
    dataBase64: Buffer.from("pdf").toString("base64")
  });

  assert.equal(result.ok, true);
  assert.equal(result.document.pages[1].page, 2);
  assert.equal(result.document.source.sourceType, "user_pdf");
  assert.equal(extractionPayload.preservePdfPages, true);
  assert.equal(extractionPayload.extractPdfFigures, false);
});

test("meeting-sum document source retains short failed extraction for diagnosis", async () => {
  const service = createMeetingSumDocumentSourceService({
    documentExtractionService: {
      extractFile: async () => Result.ok({ engine: "ocr", markdown: "过短" })
    }
  });
  const result = await service.extract({
    filename: "会议纪要.pdf",
    dataBase64: "cGRm"
  });

  assert.equal(result.ok, false);
  assert.equal(result.retainedText, "过短");
  assert.equal(result.engine, "ocr");
});

test("meeting-sum page parser reads preserved Page headings deterministically", () => {
  assert.deepEqual(parsePageHeadings([
    "## Page 1",
    "",
    "第一页",
    "## Page 2",
    "",
    "第二页"
  ].join("\n")), [
    { page: 1, text: "第一页" },
    { page: 2, text: "第二页" }
  ]);
});
