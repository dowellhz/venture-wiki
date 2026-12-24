"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createNoopPaperStore,
  createPaperWorkflowService
} = require("../industry-paper/paper-workflow-service.js");
const { inspectPaperAnalysisQuality } = require("../industry-paper/paper-quality-gate-service.js");
const { buildValidPaperReport } = require("./helpers/industry-paper-fixtures.js");

const PDF = Buffer.from("%PDF-1.4\npaper\n%%EOF");

test("paper workflow sends research output through the dedicated finalizer before review", async () => {
  let odrRepairCalled = false;
  let finalizationInput = null;
  let committed = null;
  const service = createPaperWorkflowService({
    acquisitionService: paperAcquisition(),
    parserService: paperParser("Research Then Write"),
    metadataService: metadataService(),
    analysisService: {
      analyzePaper: async () => ({
        ok: true,
        report: "# ODR 自由结构研究报告\n\n" + "研究事实与证据。".repeat(120),
        sources: [{ title: "Research source", url: "https://example.com/research" }],
        engine: "local_open_deep_research",
        model: "research-model",
        threadId: "thread_research"
      }),
      repairPaperAnalysis: async () => {
        odrRepairCalled = true;
        return { ok: true, report: buildValidPaperReport() };
      }
    },
    finalizationService: {
      isEnabled: () => true,
      finalizePaperAnalysis: async (input) => {
        finalizationInput = input;
        return {
          ok: true,
          report: buildValidPaperReport().replace("系统推断：这是一个早期", "系统推断：这是最终成稿，一个早期"),
          engine: "configured_text_model",
          model: "deepseek-chat"
        };
      }
    },
    paperStore: createNoopPaperStore(),
    wikiStore: captureDraft((payload) => { committed = payload; }),
    approveDraft: async () => ({ ok: true, entryId: "entry_finalized" }),
    appendAuditEvent: async () => {},
    now: () => "2026-08-15T04:00:00.000Z",
    id: (prefix) => `${prefix}_finalized`
  });

  const result = await service.createPaperAnalysis(uploadPayload());

  assert.equal(result.ok, true);
  assert.equal(odrRepairCalled, false);
  assert.match(finalizationInput.draftReport, /# ODR 自由结构研究报告/);
  assert.doesNotMatch(finalizationInput.draftReport, /系统未稳定|本栏目未在模型输出中稳定生成/);
  assert.equal(finalizationInput.researchSources[0].url, "https://example.com/research");
  assert.match(committed.draft.companyIntro, /这是最终成稿/);
  assert.equal(committed.draft.researchPlan.engine, "configured_text_model");
  assert.equal(finalizationInput.paperId, "paper_finalized");
});

test("paper workflow persists the best visible draft before a blocking quality result", async () => {
  let committed = null;
  const paperStore = createNoopPaperStore();
  const service = createPaperWorkflowService({
    acquisitionService: paperAcquisition(),
    parserService: paperParser("Visible Failed Draft"),
    metadataService: metadataService(),
    analysisService: {
      analyzePaper: async () => ({ ok: true, report: "# 研究报告\n" + "有价值的研究事实。".repeat(120), sources: [] }),
      repairPaperAnalysis: async () => ({ ok: false, error: "repair failed" })
    },
    paperStore,
    wikiStore: captureDraft((payload) => { committed = payload; }),
    appendAuditEvent: async () => {},
    now: () => "2026-08-15T04:00:00.000Z",
    id: (prefix) => `${prefix}_visible`
  });

  const result = await service.createPaperAnalysis(uploadPayload());

  assert.equal(result.ok, false);
  assert.equal(result.failedStep, "paper-quality");
  assert(committed?.draft);
  assert.match(committed.draft.companyIntro, /有价值的研究事实/);
  const paper = await paperStore.readPaperById(result.paperId);
  assert.equal(paper.status, "failed");
  assert.equal(paper.data.draftId, committed.draft.id);
});

test("paper workflow publishes the retained best draft when a retry report regresses", async () => {
  const retainedReport = buildValidPaperReport();
  const incomingReport = retainedReport
    .replace("# 局限、反例与未验证问题", "## 局限、反例与未验证问题")
    .replace("# 工程、行业与商业化启发", "## 工程、行业与商业化启发")
    .replace("# 影响力与引用情况", "## 影响力与引用情况")
    .replace("# 最终评价与跟踪建议", "## 最终评价与跟踪建议");
  let publishedDraft = null;
  const service = createPaperWorkflowService({
    acquisitionService: paperAcquisition(),
    parserService: paperParser("Retain Best Draft"),
    metadataService: metadataService(),
    analysisService: {
      analyzePaper: async () => ({ ok: true, report: incomingReport, sources: [] })
    },
    finalizationService: { isEnabled: () => false },
    paperStore: createNoopPaperStore(),
    draftStore: {
      writePaperAnalysisDraft: async ({ draft }) => ({
        ok: true,
        sourceId: "source_retained",
        draft: { ...draft, companyIntro: retainedReport, sourceIds: ["source_retained"] },
        preservedBestDraft: true,
        retainedQuality: inspectPaperAnalysisQuality(retainedReport),
        incomingQuality: inspectPaperAnalysisQuality(incomingReport)
      })
    },
    publishPort: {
      publishPaperAnalysisDraft: async ({ draft }) => {
        publishedDraft = draft;
        return { ok: true, status: "published", entryId: "entry_retained" };
      }
    },
    appendAuditEvent: async () => {},
    now: () => "2026-08-15T04:00:00.000Z",
    id: (prefix) => `${prefix}_retained`
  });

  const result = await service.createPaperAnalysis(uploadPayload());

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(result.entryId, "entry_retained");
  assert.equal(result.quality.presentSections.length, 9);
  assert.equal(publishedDraft.companyIntro, retainedReport);
});

function paperAcquisition() {
  return {
    acquire: async () => ({
      ok: true,
      sourceType: "upload",
      filename: "paper.pdf",
      pdfRef: "paper.pdf",
      buffer: PDF,
      size: PDF.length
    })
  };
}

function paperParser(title) {
  return {
    parsePdf: async () => ({
      ok: true,
      text: "论文正文。".repeat(120),
      pages: [{ page: 1, text: "论文原文事实：该方法提升效率。Page 1" }],
      metadata: { title }
    })
  };
}

function metadataService() {
  return { enrich: async (metadata) => ({ ok: true, metadata, citationStatus: "not_available" }) };
}

function captureDraft(record) {
  return {
    commitIngestResultState: async (payload) => {
      record(payload);
      return { ok: true, draftId: payload.draft.id, sourceId: payload.source.id };
    }
  };
}

function uploadPayload() {
  return {
    sourceType: "upload",
    filename: "paper.pdf",
    dataBase64: PDF.toString("base64")
  };
}
