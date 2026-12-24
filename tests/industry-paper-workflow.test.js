const { assertTextFragment } = require("./helpers/text-assertions.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildRetrySourcePayload, createPaperWorkflowService, createNoopPaperStore } = require("../industry-paper/paper-workflow-service.js");
const { markPaperAnalysisPublished } = require("../storage/postgres/postgres-entry-commit-store.js");

const PDF = Buffer.from("%PDF-1.4\npaper\n%%EOF");
const { buildValidPaperReport, buildPaperReportWithUnlinkedReferences } = require("./helpers/industry-paper-fixtures.js");
test("paper workflow auto publishes paper analysis into industry entries", async () => {
  let committed = null;
  const approvals = [];
  let acquisitionContextSeen = false;
  const paperStore = createNoopPaperStore();
  const service = createPaperWorkflowService({
    acquisitionService: {
      acquire: async (_payload, context = {}) => {
        if (typeof context.reportProgress === "function") acquisitionContextSeen = true;
        return { ok: true, sourceType: "upload", filename: "paper.pdf", pdfRef: "paper.pdf", buffer: PDF, size: PDF.length };
      }
    },
    parserService: {
      parsePdf: async () => ({
        ok: true,
        text: "论文正文。".repeat(120),
        pages: [{ page: 1, text: "论文原文事实：该方法提升效率。Page 1" }],
        metadata: { title: "A Useful AI Paper", authors: ["Jane Doe"], doi: "10.1234/example.paper" }
      })
    },
    metadataService: { enrich: async (metadata) => ({ ok: true, metadata: { ...metadata, citationCount: 12, citationSource: "OpenAlex" }, citationStatus: "available" }) },
    analysisService: {
      analyzePaper: async () => ({
        ok: true,
        report: buildValidPaperReport(),
        sources: [],
        engine: "configured_text_model",
        model: "deepseek-chat"
      })
    },
    paperStore,
    wikiStore: {
      commitIngestResultState: async (payload) => {
        committed = payload;
        return { ok: true, draftId: payload.draft.id, sourceId: payload.source.id };
      }
    },
    approveDraft: async (payload) => {
      approvals.push(payload);
      return { ok: true, entryId: "entry_paper_1" };
    },
    appendAuditEvent: async () => {},
    now: () => "2026-07-10T00:00:00.000Z",
    id: (prefix) => `${prefix}_1`
  });
  const progressEvents = [];
  const result = await service.createPaperAnalysis({ industryTitle: "具身智能", sourceType: "upload", filename: "paper.pdf", dataBase64: PDF.toString("base64") });
  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(result.draftId, "draft_1");
  assert.equal(result.entryId, "entry_paper_1");
  assert.equal(committed.draft.type, "行业");
  assert.equal(committed.draft.status, "草稿");
  assert.equal(committed.draft.researchTemplate, "paper_analysis");
  assert.equal(committed.draft.sourceType, "AI 文本模型");
  assert.equal(committed.draft.researchPlan.engine, "configured_text_model");
  assert.equal(committed.draft.researchPlan.model, "deepseek-chat");
  assert.equal(committed.draft.researchPlan.interpretationContractVersion, "paper_interpretation_v3");
  assert.equal(committed.draft.data.interpretation.paperType, "实证机器学习");
  assert.equal(committed.draft.data.interpretation.claims.length, 1);
  assert.equal(committed.source.sourceType, "AI 文本模型");
  assert.equal(committed.source.data.generation.engine, "configured_text_model");
  assert.equal(committed.source.data.interpretationContractVersion, "paper_interpretation_v3");
  assert.deepEqual(committed.draft.sourceIds, [committed.source.id]);
  assert.match(committed.draft.companyIntro, /类型：论文解读/);
  assert.match(committed.source.parsedText, /论文正文/);
  assert.equal(committed.pipelineItem.status, "待审核");
  assert.deepEqual(approvals[0], {
    draftId: "draft_1",
    reviewer: "论文解读自动发布",
    autoApproved: true,
    bypassQualityGate: true,
    qualityProfile: "paper_analysis"
  });
  const paper = await paperStore.readPaperById("paper_1");
  assert.equal(paper.status, "published");
  assert.equal(paper.data.draftId, "draft_1");
  assert.equal(paper.finalEntryId, "entry_paper_1");
  const sources = await paperStore.listPaperSources("paper_1");
  assert.equal(sources[0].parsedTextRef, `wiki_source:${committed.source.id}:parsedText`);
  assert.equal(sources[0].pageCount, 1);
  await service.createPaperAnalysis({
    paperId: "paper_progress",
    industryTitle: "具身智能",
    sourceType: "upload",
    filename: "paper.pdf",
    dataBase64: PDF.toString("base64")
  }, {
    reportProgress: (event) => progressEvents.push(event)
  });
  assert.equal(progressEvents.some((event) => event.stage === "fetching"), true);
  assert.equal(acquisitionContextSeen, true);
});

test("paper workflow reads citation metadata before acquiring url pdf", async () => {
  const calls = [];
  let analysisMetadata = null;
  const service = createPaperWorkflowService({
    acquisitionService: {
      acquire: async () => {
        calls.push("acquire");
        return {
          ok: true,
          sourceType: "arxiv",
          originalUrl: "https://arxiv.org/abs/1706.03762",
          resolvedUrl: "https://export.arxiv.org/pdf/1706.03762",
          filename: "1706.03762.pdf",
          pdfRef: "paper.pdf",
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
        metadata: { title: "Attention Is All You Need", arxivId: "1706.03762" }
      })
    },
    metadataService: {
      enrich: async (metadata) => {
        calls.push(`metadata:${metadata.citationCount ? "parsed" : "early"}`);
        return {
          ok: true,
          metadata: {
            ...metadata,
            title: metadata.title || "Attention Is All You Need",
            doi: metadata.doi || "10.48550/arXiv.1706.03762",
            citationCount: metadata.citationCount || 120000,
            citationSource: "OpenAlex"
          },
          citationStatus: "available"
        };
      }
    },
    analysisService: {
      analyzePaper: async ({ paperMetadata }) => {
        analysisMetadata = paperMetadata;
        return { ok: true, report: buildValidPaperReport(), sources: [] };
      }
    },
    paperStore: createNoopPaperStore(),
    wikiStore: { commitIngestResultState: async (payload) => ({ ok: true, draftId: payload.draft.id, sourceId: payload.source.id }) },
    approveDraft: async () => ({ ok: true, entryId: "entry_citation" }),
    appendAuditEvent: async () => {},
    now: () => "2026-07-10T00:00:00.000Z",
    id: (prefix) => `${prefix}_citation`
  });
  const progressEvents = [];
  const result = await service.createPaperAnalysis({
    industryTitle: "大模型",
    sourceType: "url",
    url: "https://arxiv.org/abs/1706.03762"
  }, {
    reportProgress: (event) => progressEvents.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(calls[0], "metadata:early");
  assert.equal(calls[1], "acquire");
  assert.equal(analysisMetadata.citationCount, 120000);
  assert.equal(analysisMetadata.citationSource, "OpenAlex");
  assert.equal(progressEvents.some((event) => event.message === "已读取论文引用数。"), true);
});

test("paper workflow prefers visible pdf title over mismatched external title", async () => {
  let committed = null;
  let analysisMetadata = null;
  const paperStore = createNoopPaperStore();
  const service = createPaperWorkflowService({
    acquisitionService: {
      acquire: async () => ({
        ok: true,
        sourceType: "arxiv",
        originalUrl: "https://arxiv.org/abs/2501.12948",
        resolvedUrl: "https://export.arxiv.org/pdf/2501.12948",
        filename: "2501.12948.pdf",
        pdfRef: "paper.pdf",
        buffer: PDF,
        size: PDF.length
      })
    },
    parserService: {
      parsePdf: async () => ({
        ok: true,
        text: "DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning\n\nAbstract\n\n论文正文。".repeat(80),
        textPreview: "DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning",
        pages: [{
          page: 1,
          text: "DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning\nDeepSeek-AI"
        }],
        metadata: {
          title: "DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning",
          arxivId: "2501.12948"
        }
      })
    },
    metadataService: {
      enrich: async (metadata) => ({
        ok: true,
        metadata: {
          ...metadata,
          title: "Can Open Large Language Models Catch Vulnerabilities?",
          authors: ["DeepSeek-AI"],
          doi: "10.48550/arXiv.2501.12948",
          arxivId: "2501.12948",
          citationCount: 501,
          citationSource: "OpenAlex",
          metadataSource: "OpenAlex"
        },
        citationStatus: "available"
      })
    },
    analysisService: {
      analyzePaper: async ({ paperMetadata }) => {
        analysisMetadata = paperMetadata;
        return { ok: true, report: buildValidPaperReport(), sources: [] };
      }
    },
    paperStore,
    wikiStore: {
      commitIngestResultState: async (payload) => {
        committed = payload;
        return { ok: true, draftId: payload.draft.id, sourceId: payload.source.id };
      }
    },
    approveDraft: async () => ({ ok: true, entryId: "entry_pdf_title" }),
    appendAuditEvent: async () => {},
    now: () => "2026-07-10T00:00:00.000Z",
    id: (prefix) => `${prefix}_pdf_title`
  });

  const result = await service.createPaperAnalysis({
    sourceType: "url",
    url: "https://arxiv.org/abs/2501.12948"
  });

  assert.equal(result.ok, true);
  assert.equal(analysisMetadata.title, "DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning");
  assert.equal(analysisMetadata.citationCount, 501);
  assert.equal(committed.draft.title, "DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning");
  const paper = await paperStore.readPaperById(result.paperId);
  assert.equal(paper.title, "DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning");
});

test("paper workflow can infer title when user leaves title empty", async () => {
  let committed = null;
  let analysisTitle = "";
  const service = createPaperWorkflowService({
    acquisitionService: {
      acquire: async () => ({ ok: true, sourceType: "upload", filename: "paper.pdf", pdfRef: "paper.pdf", buffer: PDF, size: PDF.length })
    },
    parserService: {
      parsePdf: async () => ({
        ok: true,
        text: "论文正文。".repeat(120),
        pages: [{ page: 1, text: "论文原文事实：该方法提升效率。Page 1" }],
        metadata: { title: "Auto Parsed Paper Title", authors: ["Jane Doe"] }
      })
    },
    metadataService: { enrich: async (metadata) => ({ ok: true, metadata, citationStatus: "not_available" }) },
    analysisService: {
      analyzePaper: async ({ paperMetadata, industryTitle }) => {
        analysisTitle = paperMetadata.title;
        assert.equal(industryTitle, "");
        return { ok: true, report: buildValidPaperReport(), sources: [] };
      }
    },
    paperStore: createNoopPaperStore(),
    wikiStore: {
      commitIngestResultState: async (payload) => {
        committed = payload;
        return { ok: true, draftId: payload.draft.id, sourceId: payload.source.id };
      }
    },
    approveDraft: async () => ({ ok: true, entryId: "entry_inferred_title" }),
    appendAuditEvent: async () => {},
    now: () => "2026-07-10T00:00:00.000Z",
    id: (prefix) => `${prefix}_inferred`
  });

  const result = await service.createPaperAnalysis({
    sourceType: "upload",
    filename: "paper.pdf",
    dataBase64: PDF.toString("base64")
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(analysisTitle, "Auto Parsed Paper Title");
  assert.equal(committed.draft.title, "Auto Parsed Paper Title");
});

test("paper workflow repairs references before quality gate", async () => {
  let committed = null;
  const progressEvents = [];
  const auditEvents = [];
  const service = createPaperWorkflowService({
    acquisitionService: {
      acquire: async () => ({
        ok: true,
        sourceType: "url",
        originalUrl: "https://arxiv.org/abs/1706.03762",
        resolvedUrl: "https://export.arxiv.org/pdf/1706.03762",
        filename: "1706.03762.pdf",
        pdfRef: "paper.pdf",
        buffer: PDF,
        size: PDF.length
      })
    },
    parserService: {
      parsePdf: async () => ({
        ok: true,
        text: "论文正文。".repeat(120),
        pages: [{ page: 1, text: "论文原文事实：该方法提升效率。Page 1" }],
        metadata: { title: "Attention Is All You Need", arxivId: "1706.03762" }
      })
    },
    metadataService: {
      enrich: async (metadata) => ({
        ok: true,
        metadata: { ...metadata, doi: "10.48550/arXiv.1706.03762" },
        citationStatus: "not_available"
      })
    },
    analysisService: { analyzePaper: async () => ({ ok: true, report: buildPaperReportWithUnlinkedReferences(), sources: [] }) },
    paperStore: createNoopPaperStore(),
    wikiStore: {
      commitIngestResultState: async (payload) => {
        committed = payload;
        return { ok: true, draftId: payload.draft.id, sourceId: payload.source.id };
      }
    },
    approveDraft: async () => ({ ok: true, entryId: "entry_paper_reference" }),
    appendAuditEvent: async (type, payload) => auditEvents.push({ type, payload }),
    now: () => "2026-07-10T00:00:00.000Z",
    id: (prefix) => `${prefix}_reference`
  });

  const result = await service.createPaperAnalysis({
    industryTitle: "大模型",
    sourceType: "url",
    url: "https://arxiv.org/abs/1706.03762"
  }, {
    reportProgress: (event) => progressEvents.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assertTextFragment(committed.draft.companyIntro, "https://export.arxiv.org/pdf/1706.03762");
  assert.equal(progressEvents.some((event) => event.stage === "analysis-debug"), true);
  assert.equal(auditEvents.some((event) => event.type === "industry.paper.references_repaired"), true);
});

test("paper workflow repairs deterministic fallback sections before publishing", async () => {
  let repairCalled = false;
  let committed = null;
  const service = createPaperWorkflowService({
    acquisitionService: { acquire: async () => ({ ok: true, sourceType: "upload", filename: "paper.pdf", pdfRef: "paper.pdf", buffer: PDF, size: PDF.length }) },
    parserService: {
      parsePdf: async () => ({
        ok: true,
        text: "论文正文。".repeat(120),
        pages: [{ page: 1, text: "论文原文事实：该方法提升效率。Page 1" }],
        metadata: { title: "A Useful AI Paper", authors: ["Jane Doe"] }
      })
    },
    metadataService: { enrich: async (metadata) => ({ ok: true, metadata, citationStatus: "not_available" }) },
    analysisService: {
      analyzePaper: async () => ({ ok: true, report: "# 论文核心内容解读\n只有综合栏目。", sources: [] }),
      repairPaperAnalysis: async () => {
        repairCalled = true;
        return { ok: true, report: buildValidPaperReport(), sources: [] };
      }
    },
    paperStore: createNoopPaperStore(),
    wikiStore: {
      commitIngestResultState: async (payload) => {
        committed = payload;
        return { ok: true, draftId: payload.draft.id, sourceId: payload.source.id };
      }
    },
    appendAuditEvent: async () => {},
    now: () => "2026-07-10T00:00:00.000Z",
    id: (prefix) => `${prefix}_repair`
  });
  const result = await service.createPaperAnalysis({
    industryTitle: "大模型",
    sourceType: "upload",
    filename: "paper.pdf",
    dataBase64: PDF.toString("base64")
  });
  assert.equal(result.ok, true);
  assert.equal(repairCalled, true);
  assert.match(committed.draft.companyIntro, /# 30秒结论/);
  assert.match(committed.draft.companyIntro, /# 核心机制与工作流程/);
  assert.doesNotMatch(committed.draft.companyIntro, /系统未稳定|本栏目未在模型输出中稳定生成/);
});

test("paper workflow reuses archived pdf for the same url", async () => {
  const paperStore = createNoopPaperStore();
  await paperStore.upsertPaperSource({
    id: "old_source",
    paperId: "old_paper",
    originalUrl: "https://arxiv.org/html/2606.19348v1",
    resolvedUrl: "https://arxiv.org/pdf/2606.19348v1.pdf",
    pdfRef: "/tmp/archived-paper.pdf",
    data: { filename: "archived-paper.pdf" }
  });
  const acquireInputs = [];
  const service = createPaperWorkflowService({
    acquisitionService: {
      acquire: async (input) => {
        acquireInputs.push(input);
        return { ok: true, sourceType: input.sourceType, filename: input.filename, pdfRef: "copied.pdf", stagedPath: "copied.pdf", buffer: PDF, size: PDF.length };
      }
    },
    parserService: {
      parsePdf: async () => ({
        ok: true,
        text: "论文正文。".repeat(120),
        pages: [{ page: 1, text: "论文原文事实：该方法提升效率。Page 1" }],
        metadata: { title: "A Useful AI Paper", authors: ["Jane Doe"], doi: "10.1234/example.paper" }
      })
    },
    metadataService: { enrich: async (metadata) => ({ ok: true, metadata: { ...metadata, citationCount: 12, citationSource: "OpenAlex" }, citationStatus: "available" }) },
    analysisService: { analyzePaper: async () => ({ ok: true, report: buildValidPaperReport(), sources: [] }) },
    paperStore,
    wikiStore: { commitIngestResultState: async (payload) => ({ ok: true, draftId: payload.draft.id }) },
    appendAuditEvent: async () => {},
    now: () => "2026-07-10T00:00:00.000Z",
    id: (prefix) => `${prefix}_cached`
  });
  const result = await service.createPaperAnalysis({
    industryTitle: "大模型",
    sourceType: "url",
    url: "https://arxiv.org/pdf/2606.19348v1.pdf"
  });
  assert.equal(result.ok, true);
  assert.equal(acquireInputs[0].sourceType, "upload");
  assert.equal(acquireInputs[0].stagedPath, "/tmp/archived-paper.pdf");
});

test("paper analysis publish commit marks paper published", async () => {
  const calls = [];
  await markPaperAnalysisPublished({
    query: async (sql, params) => calls.push({ sql, params })
  }, {
    id: "entry_1",
    type: "行业",
    researchTemplate: "paper_analysis",
    researchPlan: { paperId: "paper_1" }
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /UPDATE industry_papers/);
  assert.deepEqual(calls[0].params, ["paper_1", "entry_1"]);
});

test("paper retry can reuse previous url or archived pdf", () => {
  assert.deepEqual(buildRetrySourcePayload({
    originalUrl: "https://example.com/paper"
  }), {
    sourceType: "url",
    url: "https://example.com/paper"
  });
  assert.deepEqual(buildRetrySourcePayload({
    pdfRef: "/tmp/paper.pdf"
  }), {
    sourceType: "upload",
    stagedPath: "/tmp/paper.pdf",
    filename: "paper.pdf"
  });
});
