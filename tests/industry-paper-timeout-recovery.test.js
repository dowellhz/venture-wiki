const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPaperWorkflowService,
  createNoopPaperStore
} = require("../industry-paper/paper-workflow-service.js");

const PDF = Buffer.from("%PDF-1.4\npaper\n%%EOF");

test("paper workflow persists an explicit retryable analysis timeout", async () => {
  const paperStore = createNoopPaperStore();
  const auditEvents = [];
  const service = createPaperWorkflowService({
    acquisitionService: {
      acquire: async () => ({
        ok: true,
        sourceType: "url",
        originalUrl: "https://arxiv.org/abs/2608.09867",
        resolvedUrl: "https://export.arxiv.org/pdf/2608.09867",
        filename: "2608.09867.pdf",
        pdfRef: "/archive/2608.09867.pdf",
        buffer: PDF,
        size: PDF.length
      })
    },
    parserService: {
      parsePdf: async () => ({
        ok: true,
        text: "论文正文。".repeat(120),
        pages: [{ page: 1, text: "论文事实。Page 1" }],
        metadata: { title: "Timeout Paper", arxivId: "2608.09867" }
      })
    },
    metadataService: {
      enrich: async (metadata) => ({ ok: true, metadata, citationStatus: "not_available" })
    },
    analysisService: {
      analyzePaper: async () => ({
        ok: false,
        code: "OPEN_DEEP_RESEARCH_TIMEOUT",
        retryable: true,
        error: "Open Deep Research 研究超过 42 分钟未完成，已停止；原始材料与 checkpoint 已保留，可直接重试"
      })
    },
    paperStore,
    appendAuditEvent: async (eventType, detail) => auditEvents.push({ eventType, detail }),
    now: () => "2026-08-13T01:02:56.000Z",
    id: (prefix) => `${prefix}_timeout`
  });

  const result = await service.createPaperAnalysis({
    paperId: "paper_timeout",
    sourceType: "url",
    url: "https://arxiv.org/abs/2608.09867"
  });

  assert.equal(result.ok, false);
  assert.equal(result.failedStep, "paper-analysis");
  assert.equal(result.retryable, true);
  assert.match(result.error, /checkpoint 已保留/);
  const paper = await paperStore.readPaperById("paper_timeout");
  assert.equal(paper.status, "failed");
  assert.match(paper.failureReason, /可直接重试/);
  assert.equal(
    auditEvents.some(({ eventType, detail }) => (
      eventType === "industry.paper.failed" && detail.failedStep === "paper-analysis"
    )),
    true
  );
});
