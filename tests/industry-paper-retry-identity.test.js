"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPaperWorkflowService,
  createNoopPaperStore
} = require("../industry-paper/paper-workflow-service.js");
const { buildValidPaperReport } = require("./helpers/industry-paper-fixtures.js");

const PDF = Buffer.from("%PDF-1.4\npaper\n%%EOF");
const NOW = "2026-08-15T08:00:00.000Z";

test("paper retry preserves the published entry identity and original creation time", async () => {
  const paperStore = createNoopPaperStore();
  await paperStore.upsertPaper({
    id: "paper_existing",
    industryEntryId: "industry_ai",
    finalEntryId: "entry_existing",
    title: "Existing Paper",
    status: "published",
    data: { draftId: "draft_existing", submitter: "original-user" },
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T01:00:00.000Z"
  });
  await paperStore.upsertPaperSource({
    id: "paper_source_existing",
    paperId: "paper_existing",
    sourceType: "upload",
    pdfRef: "/data/papers/existing.pdf",
    originalUrl: "",
    resolvedUrl: "",
    data: { filename: "existing.pdf" }
  });

  let committed = null;
  const service = createPaperWorkflowService({
    acquisitionService: {
      acquire: async (payload) => {
        assert.equal(payload.sourceType, "upload");
        assert.equal(payload.stagedPath, "/data/papers/existing.pdf");
        return {
          ok: true,
          sourceType: "cached_pdf",
          filename: "existing.pdf",
          pdfRef: payload.stagedPath,
          buffer: PDF,
          size: PDF.length
        };
      }
    },
    parserService: {
      parsePdf: async () => ({
        ok: true,
        text: "论文正文。".repeat(120),
        pages: [{ page: 1, text: "论文原文事实：该方法提升效率。Page 1" }],
        metadata: { title: "Existing Paper", authors: ["Jane Doe"] }
      })
    },
    metadataService: {
      enrich: async (metadata) => ({ ok: true, metadata, citationStatus: "not_available" })
    },
    analysisService: {
      analyzePaper: async () => ({ ok: true, report: buildValidPaperReport(), sources: [] })
    },
    paperStore,
    wikiStore: {
      commitIngestResultState: async (payload) => {
        committed = payload;
        return { ok: true, draftId: payload.draft.id, sourceId: payload.source.id };
      }
    },
    approveDraft: async () => ({ ok: true, entryId: "entry_existing" }),
    appendAuditEvent: async () => {},
    now: () => "2026-08-14T00:00:00.000Z",
    id: (prefix) => `${prefix}_retry`
  });

  const result = await service.retryPaperAnalysis("paper_existing");

  assert.equal(result.ok, true);
  assert.equal(result.entryId, "entry_existing");
  assert.equal(committed.draft.id, "draft_existing");
  assert.equal(committed.draft.data.finalEntryCandidateId, "entry_existing");
  const paper = await paperStore.readPaperById("paper_existing");
  assert.equal(paper.finalEntryId, "entry_existing");
  assert.equal(paper.createdAt, "2026-08-01T00:00:00.000Z");
  assert.equal(paper.status, "published");
  assert.equal(paper.data.generationAttempt.status, "completed");
});

test("failed paper refresh keeps the existing published version and records the attempt", async () => {
  const paperStore = createNoopPaperStore();
  await paperStore.upsertPaper({
    id: "paper_published",
    industryEntryId: "industry_ai",
    finalEntryId: "entry_published",
    title: "Published Paper",
    status: "published",
    data: { draftId: "draft_published" },
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T01:00:00.000Z"
  });
  await paperStore.upsertPaperSource({
    id: "paper_source_published",
    paperId: "paper_published",
    sourceType: "upload",
    pdfRef: "/data/papers/published.pdf",
    data: { filename: "published.pdf" }
  });
  const service = createPaperWorkflowService({
    acquisitionService: {
      acquire: async () => ({
        ok: true,
        sourceType: "cached_pdf",
        filename: "published.pdf",
        pdfRef: "/data/papers/published.pdf",
        buffer: PDF,
        size: PDF.length
      })
    },
    parserService: {
      parsePdf: async () => ({
        ok: true,
        text: "论文正文。".repeat(120),
        pages: [{ page: 1, text: "论文事实。Page 1" }],
        metadata: { title: "Published Paper" }
      })
    },
    metadataService: {
      enrich: async (metadata) => ({ ok: true, metadata, citationStatus: "not_available" })
    },
    analysisService: {
      analyzePaper: async () => ({ ok: false, retryable: true, error: "研究超时" })
    },
    paperStore,
    appendAuditEvent: async () => {},
    now: () => NOW,
    id: (prefix) => `${prefix}_refresh`
  });

  const result = await service.retryPaperAnalysis("paper_published");
  const paper = await paperStore.readPaperById("paper_published");

  assert.equal(result.ok, false);
  assert.equal(result.status, "published");
  assert.equal(result.attemptStatus, "failed");
  assert.equal(paper.status, "published");
  assert.equal(paper.finalEntryId, "entry_published");
  assert.equal(paper.failureReason, "");
  assert.equal(paper.data.generationAttempt.status, "failed");
  assert.equal(paper.data.generationAttempt.failedStep, "paper-analysis");
  assert.equal(paper.data.generationAttempt.failureReason, "研究超时");
});
