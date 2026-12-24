const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createIngestMarkdownEntryService,
  shouldPreserveUploadedMarkdown,
  collectVectorIndexJobs
} = require("../ingest/ingest-markdown-entry-service.js");

function createService({ modelAnalysisService = null, audits = [] } = {}) {
  return createIngestMarkdownEntryService({
    createRepository: () => ({}),
    archiveIndexStep: {},
    approveGeneratedDraft: async () => ({}),
    modelAnalysisService,
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-01-01T00:00:00.000Z",
    inferTitle: () => "title",
    throwIfAborted: () => {},
    normalizer: {
      normalizeWikiText: (value) => String(value || "").trim(),
      summarize: (value) => String(value || "").slice(0, 20),
      cleanText: (value) => String(value || "").trim()
    }
  });
}

function createIngestHarness(overrides = {}) {
  const added = { sources: [], drafts: [], pipeline: [] };
  const events = [];
  const service = createIngestMarkdownEntryService({
    createRepository: () => ({
      draftCount: () => 0,
      addSource: (value) => added.sources.push(value),
      addDraft: (value) => added.drafts.push(value),
      addPipelineItem: (value) => added.pipeline.push(value)
    }),
    archiveIndexStep: { archiveAndIndexMaterial: async () => ({ vectorIndexJob: { jobId: "vector_1" } }) },
    approveGeneratedDraft: async () => ({ ok: true, entryId: "entry_1", entryTitle: "Published" }),
    audit: { record: async () => {} },
    eventBus: { emit: async (...args) => events.push(args) },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-01-01T00:00:00.000Z",
    inferTitle: () => "Inferred title",
    throwIfAborted: () => {},
    normalizer: {
      normalizeWikiText: (value) => String(value || "").trim(),
      summarize: (value) => String(value || "").slice(0, 30),
      cleanText: (value) => String(value || "").trim()
    },
    ...overrides,
    ...(overrides.modelAnalysisService ? { modelAnalysisService: {
      getMarkdownGenerationRevisions: () => ({ polish: "fixture-polish", summary: "fixture-summary" }),
      ...overrides.modelAnalysisService
    } } : {})
  });
  return { service, added, events };
}

test("markdown entry service preserves explicit markdown uploads", () => {
  assert.equal(shouldPreserveUploadedMarkdown({ title: "report.md" }), true);
  assert.equal(shouldPreserveUploadedMarkdown({ filename: "report.markdown" }), true);
  assert.equal(shouldPreserveUploadedMarkdown({ mime: "text/markdown" }), true);
  assert.equal(shouldPreserveUploadedMarkdown({ title: "report.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), false);
});

test("markdown entry service collects archive vector job", () => {
  assert.deepEqual(collectVectorIndexJobs({}), []);
  assert.deepEqual(collectVectorIndexJobs({ vectorIndexJob: { jobId: "job_markdown" } }), [{ jobId: "job_markdown" }]);
});

test("markdown entry polish bypasses absent model collaborator", async () => {
  const service = createService();
  assert.equal(await service.polishMarkdownEntry("行业", "original markdown", {}, {}, {}), "original markdown");
  assert.equal(await service.summarizeMarkdownEntry("行业", "body", {}, {}), "");
});

test("markdown entry polish returns useful model output and reports progress", async () => {
  const progress = [];
  const service = createService({
    modelAnalysisService: {
      polishMarkdownEntry: async () => "# Polished\n" + "content ".repeat(20)
    }
  });
  const result = await service.polishMarkdownEntry("行业", "original ".repeat(20), { title: "report" }, {}, {
    reportProgress: (event) => progress.push(event)
  });
  assert.match(result, /^# Polished/);
  assert.equal(progress[0].stage, "markdown-polish");
});

test("markdown entry polish rejects summarized output and audits fallback", async () => {
  const audits = [];
  const service = createService({
    audits,
    modelAnalysisService: { polishMarkdownEntry: async () => "tiny" }
  });
  const original = "original detailed markdown ".repeat(100);
  assert.equal(await service.polishMarkdownEntry("行业", original, { title: "report" }, {}, {}), original);
  assert.equal(audits[0].type, "model.markdown_polish.rejected");
  assert(audits[0].detail.originalLength > audits[0].detail.polishedLength);
});

test("markdown entry polish catches model failures and reports fallback", async () => {
  const audits = [];
  const progress = [];
  const service = createService({
    audits,
    modelAnalysisService: { polishMarkdownEntry: async () => { throw new Error("model offline"); } }
  });
  const result = await service.polishMarkdownEntry("速递", "original", {}, {}, {
    reportProgress: (event) => progress.push(event)
  });
  assert.equal(result, "original");
  assert.equal(audits[0].type, "model.markdown_polish.fallback");
  assert.equal(progress.at(-1).stage, "markdown-polish-fallback");
});

test("markdown entry summary delegates normalized request and progress", async () => {
  const progress = [];
  const calls = [];
  const service = createService({
    modelAnalysisService: {
      summarizeMarkdownEntry: async (payload, context) => {
        calls.push({ payload, context });
        return "summary";
      }
    }
  });
  const context = { reportProgress: (event) => progress.push(event) };
  assert.equal(await service.summarizeMarkdownEntry("行业", "body", {}, context), "summary");
  assert.equal(calls[0].payload.title, "行业资料");
  assert.equal(progress[0].stage, "markdown-summary");
});

test("markdown entry ingest rejects missing body after abort check", async () => {
  const harness = createIngestHarness();
  await assert.rejects(harness.service.ingestMarkdownEntry({ sources: [] }, { title: "empty.pdf", text: "" }, {
    entryType: "行业",
    uploader: "tester",
    channel: "upload"
  }), /不能只用文件名/);
});

test("markdown entry ingest builds archives publishes events and vector jobs", async () => {
  const progress = [];
  const harness = createIngestHarness();
  const result = await harness.service.ingestMarkdownEntry({ entries: [], sources: [], drafts: [] }, {
    title: "report.md",
    text: "# 行业定义\n这是完整行业报告正文。",
    channel: "upload",
    researchPlan: { sections: ["行业定义"] }
  }, {
    entryType: "行业",
    entryName: "Explicit title",
    uploader: "tester",
    channel: "upload",
    sourceType: "员工上传资料"
  }, { reportProgress: (event) => progress.push(event) });
  assert.equal(result.draft.title, "Explicit title");
  assert.equal(result.draft.type, "行业");
  assert.equal(result.autoApproval.ok, true);
  assert.deepEqual(result.vectorIndexJobs, [{ jobId: "vector_1" }]);
  assert.equal(harness.added.sources.length, 1);
  assert.equal(harness.added.drafts.length, 1);
  assert.equal(harness.added.pipeline.length, 1);
  assert.equal(harness.events.length, 1);
  assert(progress.some((event) => event.stage === "archive-vector"));
  assert(progress.some((event) => event.stage === "publish" && event.status === "success"));
});

test("markdown entry ingest skips actively used duplicate sources", async () => {
  const audits = [];
  const material = { title: "report.md", text: "same body", path: "https://example.com/report" };
  const { buildSourceFingerprint } = require("../ingest-pipeline/source-draft-builder.js");
  const fingerprint = buildSourceFingerprint(material);
  const harness = createIngestHarness({ audit: { record: async (type, detail) => audits.push({ type, detail }) } });
  const duplicate = { id: "s1", sourceFingerprint: fingerprint, usedBy: ["e1"] };
  const result = await harness.service.ingestMarkdownEntry({
    entries: [{ id: "e1", type: "行业" }],
    sources: [duplicate],
    drafts: []
  }, material, { entryType: "行业", uploader: "tester" });
  assert.equal(result.skipped, true);
  assert.equal(result.duplicateSource, duplicate);
  assert.equal(audits[0].type, "source.duplicate.skip");
});

test("markdown resume retains draft before archive and reuses source draft and pipeline identities", async () => {
  const { createIngestCheckpointManager } = require("../ingest-pipeline/ingest-checkpoint.js");
  let checkpointData = {}, summaries = 0, ids = 0, attempts = 0;
  const retained = [], seen = [];
  const manager = () => createIngestCheckpointManager({ checkpointData, checkpoint: async value => { checkpointData = structuredClone(value); return { ok: true }; } });
  const harness = createIngestHarness({ id: prefix => `${prefix}_${++ids}`,
    modelAnalysisService: { summarizeMarkdownEntry: async () => { summaries++; return "summary"; } },
    retainGeneratedResults: async results => retained.push(structuredClone(results[0])),
    archiveIndexStep: { archiveAndIndexMaterial: async request => {
      seen.push(request); assert(retained.some(item => item.source.id === request.source.id));
      assert(request.resume.checkpointManager.getMaterial("m").markdownDraft);
      if (++attempts === 1) throw new Error("archive interrupted");
      return { ok: true };
    } }
  });
  const material = { title: "report.md", text: "# Full report\nEvidence and analysis." }, options = { entryType: "行业" };
  await assert.rejects(harness.service.ingestMarkdownEntry({}, material, options, {}, { checkpointKey: "m", checkpointManager: manager() }), /archive interrupted/);
  const saved = checkpointData.ingestMaterials.m.markdownDraft.result;
  const result = await harness.service.ingestMarkdownEntry({}, material, { ...options, executionLease: { leaseId: "new" } }, {}, { checkpointKey: "m", checkpointManager: manager() });
  assert.equal(summaries, 1); assert.equal(ids, 3);
  assert.equal(result.source.id, saved.source.id); assert.equal(result.draft.id, saved.draft.id); assert.equal(result.pipelineItem.id, saved.pipelineItem.id);
  assert.equal(seen.length, 2);
  await assert.rejects(harness.service.ingestMarkdownEntry({}, { ...material, text: "changed input" }, options, {}, { checkpointKey: "m", checkpointManager: manager() }), { code: "INGEST_MARKDOWN_CHECKPOINT_CONFLICT" });
  assert.equal(summaries, 1); assert.equal(attempts, 2);
});

test("markdown checkpoint save failure leaves visible retained draft and stops archive", async () => {
  const { createIngestCheckpointManager } = require("../ingest-pipeline/ingest-checkpoint.js");
  let retained = null, archives = 0;
  const harness = createIngestHarness({ retainGeneratedResults: async results => { retained = structuredClone(results[0]); },
    archiveIndexStep: { archiveAndIndexMaterial: async () => { archives++; } } });
  const manager = createIngestCheckpointManager({ checkpoint: async () => { throw new Error("checkpoint unavailable"); } });
  await assert.rejects(harness.service.ingestMarkdownEntry({}, { title: "report.md", text: "visible report" }, { entryType: "行业" }, {}, { checkpointKey: "m", checkpointManager: manager }), /checkpoint unavailable/);
  assert(retained.draft.id); assert.equal(retained.draft.companyIntro, "visible report"); assert.equal(archives, 0);
});

test("markdown restored source is not skipped as a duplicate, but a different source blocks recovery", async () => {
  const { createIngestCheckpointManager } = require("../ingest-pipeline/ingest-checkpoint.js");
  const { buildSourceFingerprint } = require("../ingest-pipeline/source-draft-builder.js");
  const manager = createIngestCheckpointManager();
  const material = { title: "report.md", text: "same report", path: "https://example.com/report" };
  const options = { entryType: "行业" }, resume = { checkpointKey: "m", checkpointManager: manager };
  const first = createIngestHarness();
  const result = await first.service.ingestMarkdownEntry({}, material, options, {}, resume);
  const state = { entries: [{ id: "e", type: "行业" }], sources: [{ id: result.source.id, sourceFingerprint: buildSourceFingerprint(material), usedBy: ["e"] }], drafts: [] };
  const restored = await first.service.ingestMarkdownEntry(state, material, options, {}, resume);
  assert.equal(restored.skipped, undefined); assert.equal(restored.draft.id, result.draft.id);
  state.sources[0].id = "other-source";
  await assert.rejects(first.service.ingestMarkdownEntry(state, material, options, {}, resume), { code: "INGEST_MARKDOWN_SOURCE_CONFLICT" });
});

test("Markdown keeps parsed and polished drafts visible before summary and resumes only unfinished summary", async () => {
  const { createIngestCheckpointManager } = require("../ingest-pipeline/ingest-checkpoint.js");
  let checkpointData = {}, polishCalls = 0, summaryCalls = 0, ids = 0;
  const visible = [];
  const raw = "Original detailed evidence. ".repeat(30), polished = "# Polished report\n" + raw;
  const harness = createIngestHarness({ id: prefix => `${prefix}_${++ids}`,
    retainGeneratedResults: async results => visible.push(structuredClone(results[0])),
    modelAnalysisService: {
      polishMarkdownEntry: async () => {
        polishCalls++; assert.equal(visible.at(-1).draft.companyIntro, raw.trim());
        assert.equal(visible.at(-1).draft.generationState.stage, "markdown-polish");
        return polished;
      },
      summarizeMarkdownEntry: async () => {
        summaryCalls++; assert.equal(visible.at(-1).draft.companyIntro, polished.trim());
        assert.equal(visible.at(-1).draft.generationState.stage, "markdown-summary");
        if (summaryCalls === 1) throw new Error("summary unavailable"); return "summary";
      }
    }
  });
  const manager = () => createIngestCheckpointManager({ checkpointData, checkpoint: async value => { checkpointData = structuredClone(value); return { ok: true }; } });
  const material = { title: "report.pdf", text: raw }, options = { entryType: "行业" };
  await assert.rejects(harness.service.ingestMarkdownEntry({}, material, options, {}, { checkpointKey: "m", checkpointManager: manager() }), /summary unavailable/);
  const partial = checkpointData.ingestMaterials.m.markdownGeneration;
  assert.equal(partial.stage, "polished"); assert.equal(partial.result.draft.companyIntro, polished.trim());
  const result = await harness.service.ingestMarkdownEntry({}, material, options, {}, { checkpointKey: "m", checkpointManager: manager() });
  assert.equal(result.draft.id, partial.result.draft.id); assert.equal(result.source.id, partial.result.source.id);
  assert.equal(result.draft.generationState, null); assert.equal(polishCalls, 1); assert.equal(summaryCalls, 2); assert.equal(ids, 3);
});

test("Markdown parsed stage save failure stops all model calls while retaining the raw draft", async () => {
  const { createIngestCheckpointManager } = require("../ingest-pipeline/ingest-checkpoint.js");
  let visible, calls = 0;
  const harness = createIngestHarness({ retainGeneratedResults: async results => { visible = results[0]; },
    modelAnalysisService: { polishMarkdownEntry: async () => { calls++; }, summarizeMarkdownEntry: async () => { calls++; } } });
  const manager = createIngestCheckpointManager({ checkpoint: async () => ({ ok: false, error: "write unavailable" }) });
  await assert.rejects(harness.service.ingestMarkdownEntry({}, { title: "report.pdf", text: "retained raw body" }, { entryType: "行业" }, {}, { checkpointKey: "m", checkpointManager: manager }), /write unavailable/);
  assert.equal(visible.draft.companyIntro, "retained raw body"); assert.equal(visible.draft.generationState.status, "incomplete"); assert.equal(calls, 0);
});

test("Markdown summary dependency changes reuse polished body while polish changes rerun downstream only", async () => {
  const { createIngestCheckpointManager } = require("../ingest-pipeline/ingest-checkpoint.js");
  const manager = createIngestCheckpointManager(); let polish = 0, summary = 0, ids = 0;
  let revisions = { polish: "p1", summary: "s1" };
  const harness = createIngestHarness({ id: prefix => `${prefix}_${++ids}`, modelAnalysisService: {
    getMarkdownGenerationRevisions: () => revisions,
    polishMarkdownEntry: async ({ markdown }) => { polish++; return `# Version ${polish}\n${markdown}`; },
    summarizeMarkdownEntry: async () => { summary++; return `summary ${summary}`; }
  } });
  const material = { title: "report.pdf", text: "Detailed original source. ".repeat(25) }, options = { entryType: "行业" }, resume = { checkpointKey: "m", checkpointManager: manager };
  const first = await harness.service.ingestMarkdownEntry({}, material, options, {}, resume);
  revisions = { ...revisions, summary: "s2" };
  const second = await harness.service.ingestMarkdownEntry({}, material, options, {}, resume);
  assert.equal(polish, 1); assert.equal(summary, 2); assert.equal(second.draft.companyIntro, first.draft.companyIntro);
  revisions = { ...revisions, polish: "p2" };
  const third = await harness.service.ingestMarkdownEntry({}, material, options, {}, resume);
  assert.equal(polish, 2); assert.equal(summary, 3); assert.notEqual(third.draft.companyIntro, first.draft.companyIntro);
  assert.equal(third.draft.id, first.draft.id); assert.equal(ids, 3);
});

test("Markdown configuration changing during a model stage preserves returned body without advancing checkpoint", async () => {
  const { createIngestCheckpointManager } = require("../ingest-pipeline/ingest-checkpoint.js");
  const manager = createIngestCheckpointManager(); let revisions = { polish: "p1", summary: "s1" }, summaries = 0, visible;
  const harness = createIngestHarness({ retainGeneratedResults: async results => { visible = structuredClone(results[0]); }, modelAnalysisService: {
    getMarkdownGenerationRevisions: () => revisions,
    polishMarkdownEntry: async ({ markdown }) => { revisions = { polish: "p2", summary: "s1" }; return `# Returned body\n${markdown}`; },
    summarizeMarkdownEntry: async () => { summaries++; return "summary"; }
  } });
  await assert.rejects(harness.service.ingestMarkdownEntry({}, { title: "report.pdf", text: "Original detail. ".repeat(25) }, { entryType: "行业" }, {}, { checkpointKey: "m", checkpointManager: manager }), { code: "MARKDOWN_GENERATION_REVISION_CHANGED" });
  assert.match(visible.draft.companyIntro, /^# Returned body/); assert.equal(summaries, 0);
  assert.equal(manager.getMaterial("m").markdownGeneration.stage, "parsed");
});
