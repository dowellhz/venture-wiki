const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildSupportingSourcesForMaterial,
  buildFinancingSupplementAnalysisContext,
  createIngestCompanyMaterialService,
  isUsCompanyRadarMaterial,
  collectVectorIndexJobs,
  reportCompanyResearchGroupProgress
} = require("../ingest/ingest-company-material-service.js");

test("company material service detects US radar material markers", () => {
  assert.equal(isUsCompanyRadarMaterial({ channel: "US公司雷达" }), true);
  assert.equal(isUsCompanyRadarMaterial({ tags: ["us_company_radar"] }), true);
  assert.equal(isUsCompanyRadarMaterial({}, { sourceType: "US雷达" }), true);
  assert.equal(isUsCompanyRadarMaterial({ channel: "融资雷达" }), false);
});

test("company material service builds deduped supporting sources", () => {
  let nextId = 0;
  const sources = buildSupportingSourcesForMaterial({
    material: {
      title: "主来源",
      path: "https://example.test/main",
      sourceType: "US公司雷达",
      channel: "US雷达",
      supportingSources: [
        { title: "重复主来源", path: "https://example.test/main", parsedText: "重复" },
        { title: "补充来源", path: "https://example.test/support", parsedText: "补充资料正文" },
        { title: "无正文来源", path: "", parsedText: "" },
        { title: "补充来源副本", path: "https://example.test/support", parsedText: "重复补充" }
      ]
    },
    options: { uploader: "测试" },
    createdAt: "2026-07-07T00:00:00.000Z",
    sourceIdFactory: () => `src_${++nextId}`
  });

  assert.equal(sources.length, 1);
  assert.equal(sources[0].path, "https://example.test/support");
  assert.equal(sources[0].type, "US公司雷达");
  assert.equal(sources[0].channel, "US雷达");
});

test("company material service collects vector index jobs", () => {
  assert.deepEqual(collectVectorIndexJobs({}), []);
  assert.deepEqual(collectVectorIndexJobs({ vectorIndexJob: { jobId: "job_1" } }), [{ jobId: "job_1" }]);
});

function createMaterialServiceFixture({ supplementalChanged = false, eventBus = null, generationState = null, retainGeneratedResults = null, supplementError = null } = {}) {
  const calls = [];
  let analysisCalls = 0;
  const idCounts = new Map();
  const repo = {
    addSource: (value) => calls.push(["source", value]),
    addDraft: (value) => calls.push(["draft", value]),
    addPipelineItem: (value) => calls.push(["pipeline", value])
  };
  const service = createIngestCompanyMaterialService({
    createRepository: () => repo,
    retainGeneratedResults,
    analyzeDraftStep: { analyzeAndBuildDraft: async ({ sourceId, draftId, context }) => {
      analysisCalls += 1;
      calls.push(["analysis-context", context]);
      return {
        analysis: {
          title: "Acme",
          summary: "Acme summary",
          companyIntro: "Acme intro",
          companyIntroData: { basicInfo: { 公司名称: "Acme" } },
          sections: { 核心业务: "Software", 本轮融资: "Series A", 融资历史: "" }
        },
        source: { id: sourceId, title: "Acme source", sourceFingerprint: "main" },
        draft: { id: draftId || "draft-1", title: "Acme", type: "公司", summary: "Acme summary", companyIntro: "Acme intro", sections: { 核心业务: "Software" }, sourceIds: [sourceId], generationState },
        title: "Acme",
        createdAt: "2026-07-14T00:00:00.000Z",
        cleanedText: "cleaned"
      };
    } },
    archiveIndexStep: { archiveAndIndexMaterial: async () => ({ vectorIndexJob: { jobId: "vector-1" } }) },
    approveGeneratedDraft: async (_state, _draft, options, context) => {
      calls.push(["approve", options, context]);
      return options.autoApprove === false ? null : { ok: true, entryId: "entry-1" };
    },
    maybeSupplementNewCompanyFinancing: async () => {
      if (supplementError) throw supplementError;
      return ({
      changed: supplementalChanged,
      supplementText: supplementalChanged ? "Acme seed financing supplement" : "",
      pages: supplementalChanged ? [{ url: "https://example.test/seed", rawText: "seed financing" }] : []
      });
    },
    audit: { record: async (...args) => calls.push(["audit", ...args]) },
    eventBus,
    id: (prefix) => {
      const next = (idCounts.get(prefix) || 0) + 1;
      idCounts.set(prefix, next);
      return `${prefix}-${next}`;
    },
    now: () => "2026-07-14T00:00:00.000Z",
    templates: { 公司: ["公司简介", "核心业务"] },
    throwIfAborted: (signal) => { if (signal?.aborted) throw new Error("aborted"); },
    timeCompanyGeneration: async (operation, _label, _context, _meta, run) => { calls.push(["timing", operation]); return run(); }
  });
  return { service, calls, getAnalysisCalls: () => analysisCalls };
}

test("company material service runs analysis, supplement, archive, publish and US supporting sources", async () => {
  const events = [];
  const progress = [];
  const modelCallBudget = { reserve: async () => ({ ok: false }) };
  const fixture = createMaterialServiceFixture({
    supplementalChanged: true,
    eventBus: { emit: async (...args) => events.push(args) }
  });
  const result = await fixture.service.ingestMaterial({ entries: [], sources: [], drafts: [] }, {
    title: "Acme funding",
    companyName: "Acme",
    text: "Acme material",
    origin: "us_company_radar",
    channel: "US公司雷达",
    sourceType: "US公司雷达",
    supportingSources: [
      { title: "Support", path: "https://example.test/support", text: "support body" },
      { title: "Empty", path: "", parsedText: "" }
    ]
  }, {
    uploader: "US radar",
    actor: "worker",
    channel: "US雷达",
    sourceType: "US公司雷达"
  }, { modelCallBudget, reportProgress: (value) => progress.push(value) }, {
    checkpointKey: "material-1",
    checkpointManager: {
      getMaterial: () => ({ companyResearchGroups: { status: "planned", groups: { core: { key: "core", label: "核心业务", status: "planned", priority: 1 } } } }),
      patchMaterial: async (...args) => fixture.calls.push(["checkpoint", ...args])
    }
  });

  assert.deepEqual(fixture.calls.filter(([type]) => type === "timing").map(([, operation]) => operation), [
    "analyzeAndBuildDraft",
    "maybeSupplementNewCompanyFinancing",
    "reanalyzeAfterFinancingSupplement",
    "archiveAndIndexMaterial",
    "approveGeneratedDraft"
  ]);
  assert.equal(fixture.getAnalysisCalls(), 2);
  assert.equal(fixture.calls.find(([type]) => type === "approve")[2].modelCallBudget, modelCallBudget);
  const analysisContexts = fixture.calls.filter(([type]) => type === "analysis-context").map(([, value]) => value);
  assert.equal(analysisContexts[0].restrictAnalysisToTargetFields, undefined);
  assert.equal(analysisContexts[1].restrictAnalysisToTargetFields, true);
  assert.deepEqual(analysisContexts[1].analysisTargetSections, ["本轮融资", "融资历史"]);
  assert.equal(analysisContexts[1].analysisMaterialOverride.text, "Acme seed financing supplement");
  assert.equal(analysisContexts[1].analysisFallback.sections.核心业务, "Software");
  assert.equal(result.autoApproval.entryId, "entry-1");
  assert.deepEqual(result.vectorIndexJobs, [{ jobId: "vector-1" }]);
  assert.equal(result.draft.sourceIds.length, 2);
  assert.equal(fixture.calls.filter(([type]) => type === "source").length, 2);
  assert.equal(events.length, 1);
  assert.equal(progress.some(({ stage }) => stage === "archive-vector"), true);
  assert.equal(progress.some(({ stage }) => stage === "write-review"), true);
  assert.equal(progress.some(({ stage }) => stage === "company-field-analysis"), true);
});

test("financing supplement analysis context keeps the full result as fallback and scopes model input", () => {
  const context = buildFinancingSupplementAnalysisContext({
    context: { requestId: "req-1" },
    material: { title: "Acme", companyName: "Acme", text: "full source" },
    supplemental: { supplementText: "seed round evidence", pages: [{ url: "https://example.test/seed" }] },
    analysisResult: { analysis: { summary: "existing", sections: { 核心业务: "software" } } }
  });

  assert.equal(context.restrictAnalysisToTargetFields, true);
  assert.deepEqual(context.analysisTargetSections, ["本轮融资", "融资历史"]);
  assert.equal(context.analysisMaterialOverride.text, "seed round evidence");
  assert.equal(context.analysisFallback.sections.核心业务, "software");
});

test("company material service retains an incomplete timed-out generation as a visible draft", async () => {
  const progress = [];
  const fixture = createMaterialServiceFixture({
    generationState: {
      status: "incomplete",
      timeoutFailures: 3,
      circuitOpen: true
    }
  });

  const result = await fixture.service.ingestMaterial({ entries: [], sources: [], drafts: [] }, {
    title: "Acme source",
    companyName: "Acme",
    text: "source body"
  }, {
    uploader: "融资雷达后台",
    autoApprove: true
  }, {
    reportProgress: (event) => progress.push(event)
  });

  assert.equal(result.draft.id, "draft-1");
  assert.equal(result.autoApproval, null);
  assert.equal(fixture.calls.find(([type]) => type === "approve")[1].autoApprove, false);
  assert.equal(fixture.calls.some(([type, event]) => (
    type === "audit" && event === "ingest.company_generation.draft_retained"
  )), true);
  assert.equal(progress.some((event) => /可见草稿/.test(event.message || "")), true);
});

test("company material service continues automatic approval after an isolated degraded timeout", async () => {
  const fixture = createMaterialServiceFixture({
    generationState: {
      status: "degraded",
      timeoutFailures: 1,
      circuitOpen: false
    }
  });

  const result = await fixture.service.ingestMaterial({ entries: [], sources: [], drafts: [] }, {
    title: "Acme source",
    companyName: "Acme",
    text: "source body"
  }, {
    uploader: "融资雷达后台",
    autoApprove: true
  });

  assert.equal(result.draft.id, "draft-1");
  assert.equal(fixture.calls.find(([type]) => type === "approve")[1].autoApprove, true);
  assert.equal(fixture.calls.some(([type, event]) => (
    type === "audit" && event === "ingest.company_generation.draft_retained"
  )), false);
});

test("company material service persists structured radar financing before approval", async () => {
  const fixture = createMaterialServiceFixture();
  const result = await fixture.service.ingestMaterial({ entries: [], sources: [], drafts: [] }, {
    title: "Acme 完成 A 轮融资",
    companyName: "Acme",
    text: "Acme 是一家企业软件公司，2026年8月17日完成 A 轮融资。",
    path: "https://example.test/acme-funding",
    companyIngestCandidate: {
      kind: "CompanyIngestCandidate",
      companyName: "Acme",
      rawCompanyName: "Acme",
      displayName: "Acme",
      source: {
        url: "https://example.test/acme-funding",
        title: "Acme 完成 A 轮融资",
        text: "Acme 是一家企业软件公司，2026年8月17日完成 A 轮融资。"
      },
      financing: {
        date: "2026年8月17日",
        round: "A轮",
        amount: "数千万元",
        investors: "测试资本"
      }
    }
  }, {
    uploader: "融资雷达后台",
    autoApprove: true
  });

  assert.match(result.draft.sections.本轮融资, /2026年8月17日/);
  assert.match(result.draft.sections.融资历史, /2026年8月17日/);
  assert.equal(
    fixture.calls.some(([type, event]) => type === "audit" && event === "ingest.financing_radar.structured_candidate_applied"),
    true
  );
});

test("company material service retains an unverified semantic fallback without auto publishing", async () => {
  const fixture = createMaterialServiceFixture({
    generationState: {
      status: "incomplete",
      semanticFallback: true,
      retryable: true,
      reason: "model_credentials_unavailable"
    }
  });

  const result = await fixture.service.ingestMaterial({ entries: [], sources: [], drafts: [] }, {
    title: "Acme source",
    companyName: "Acme",
    text: "source body"
  }, {
    uploader: "自动入库",
    autoApprove: true
  });

  assert.equal(result.draft.generationState.semanticFallback, true);
  assert.equal(result.autoApproval, null);
  assert.equal(fixture.calls.find(([type]) => type === "approve")[1].autoApprove, false);
  const retainedAudit = fixture.calls.find(([type, event]) => (
    type === "audit" && event === "ingest.company_generation.draft_retained"
  ));
  assert.equal(retainedAudit[2].reason, "unverified_semantic_fallback");
  assert.equal(retainedAudit[2].generationReason, "model_credentials_unavailable");
});

test("company material service restores checkpointed analysis without rerunning the model", async () => {
  const fixture = createMaterialServiceFixture();
  const checkpointAnalysis = {
    source: { id: "src-restored" },
    draft: { id: "draft-restored", title: "Restored", type: "公司", summary: "summary", sections: {}, sourceIds: ["src-restored"] },
    title: "Restored",
    createdAt: "2026-07-14T00:00:00.000Z",
    cleanedText: "cleaned"
  };
  const progress = [];
  const result = await fixture.service.ingestMaterial({ entries: [], sources: [], drafts: [] }, { title: "Restored material", text: "body" }, { channel: "upload" }, {
    reportProgress: (value) => progress.push(value)
  }, {
    checkpointKey: "material-1",
    checkpointManager: { getMaterial: () => ({ analysisResult: checkpointAnalysis }) }
  });
  assert.equal(fixture.getAnalysisCalls(), 0);
  assert.equal(result.draft.id, "draft-restored");
  assert.equal(progress.some(({ message }) => /已恢复/.test(message)), true);
});

test("company material service skips active duplicate sources", async () => {
  const fixture = createMaterialServiceFixture();
  const material = { title: "Duplicate", path: "https://example.test/source", text: "body" };
  const { buildSourceFingerprint } = require("../ingest-pipeline/source-draft-builder.js");
  const duplicate = { id: "src-old", sourceFingerprint: buildSourceFingerprint(material), usedBy: ["entry-old"] };
  const result = await fixture.service.ingestMaterial({
    entries: [{ id: "entry-old", type: "公司" }], sources: [duplicate], drafts: []
  }, material, { uploader: "" });
  assert.equal(result.skipped, true);
  assert.equal(result.duplicateSource.id, "src-old");
  assert.equal(fixture.calls[0][0], "audit");
});

test("company material helpers cover marker, source cap and progress defaults", () => {
  assert.equal(isUsCompanyRadarMaterial({ origin: "US" }), true);
  assert.equal(isUsCompanyRadarMaterial({ jobOrigin: "us_company_radar" }), true);
  assert.equal(isUsCompanyRadarMaterial({ uploader: "US radar" }), false);
  assert.equal(isUsCompanyRadarMaterial({}, { tags: ["US雷达"] }), true);
  const sources = buildSupportingSourcesForMaterial({
    material: { supportingSources: Array.from({ length: 12 }, (_, index) => ({ title: `s${index}`, path: `https://example.test/${index}` })) },
    options: { sourceType: "fallback", channel: "fallback" },
    sourceIdFactory: () => "same-id"
  });
  assert.equal(sources.length, 8);
  const progress = [];
  reportCompanyResearchGroupProgress({ reportProgress: (value) => progress.push(value) }, {}, {});
  assert.deepEqual(progress, []);
});

test("company body is retained before a failing financing supplement", async () => {
  const saved = [];
  const fixture = createMaterialServiceFixture({
    supplementError: new Error("search unavailable"),
    retainGeneratedResults: async results => saved.push(structuredClone(results[0]))
  });
  await assert.rejects(fixture.service.ingestMaterial(
    { entries: [], sources: [], drafts: [] }, { title: "Acme", text: "source" }, {}
  ), /search unavailable/);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].draft.sections.核心业务, "Software");
  assert.equal(fixture.calls.some(call => call[0] === "approve"), false);
});

test("company body is visible before checkpoint failure and no publication follows", async () => {
  const saved = [];
  const fixture = createMaterialServiceFixture({
    retainGeneratedResults: async results => saved.push(structuredClone(results[0]))
  });
  await assert.rejects(fixture.service.ingestMaterial(
    { entries: [], sources: [], drafts: [] }, { title: "Acme", text: "source" }, {}, {},
    { checkpointKey: "material", checkpointManager: {
      getMaterial: () => ({}),
      patchMaterial: async () => { assert.ok(saved.length > 0); throw new Error("checkpoint unavailable"); }
    } }
  ), /checkpoint unavailable/);
  assert.equal(saved.at(-1).draft.id, "draft-1");
  assert.equal(fixture.calls.some(call => call[0] === "approve"), false);
});

test("lost execution stops after retaining the model result before extra research or approval", async () => {
  let retained = null;
  const fixture = createMaterialServiceFixture({
    supplementalChanged: true,
    retainGeneratedResults: async (results, options) => {
      retained = structuredClone(results[0]);
      assert.equal(options.executionLease.leaseId, "old");
      throw Object.assign(new Error("lost execution"), { code: "JOB_EXECUTION_LEASE_LOST", retainedDraftId: "late" });
    }
  });
  await assert.rejects(fixture.service.ingestMaterial(
    { entries: [], sources: [], drafts: [] }, { title: "Acme", text: "source" },
    { executionLease: { jobId: "job", leaseId: "old" } }
  ), { code: "JOB_EXECUTION_LEASE_LOST", retainedDraftId: "late" });
  assert.equal(retained.draft.id, "draft-1");
  assert.equal(fixture.getAnalysisCalls(), 1);
  assert.equal(fixture.calls.some(call => call[0] === "approve" || call[1] === "maybeSupplementNewCompanyFinancing"), false);
});


test("company resumes initial analysis after supplement failure despite its retained active source", async () => {
  const { createIngestCheckpointManager } = require("../ingest-pipeline/ingest-checkpoint.js");
  const { buildSourceFingerprint } = require("../ingest-pipeline/source-draft-builder.js");
  const material = { title: "Acme", text: "source", path: "https://example.test/resume-initial" };
  let durable, retained;
  const save = async results => {
    results[0].source.sourceFingerprint = buildSourceFingerprint(material);
    retained = structuredClone(results[0]);
  };
  const first = createMaterialServiceFixture({ supplementError: new Error("search unavailable"), retainGeneratedResults: save });
  const manager = createIngestCheckpointManager({ checkpoint: async patch => { durable = structuredClone(patch); return { ok: true }; } });
  await assert.rejects(first.service.ingestMaterial({ entries: [], sources: [], drafts: [] }, material, {}, {},
    { checkpointKey: "material", checkpointManager: manager }), /search unavailable/);
  assert.equal(first.getAnalysisCalls(), 1);
  assert.equal(durable?.ingestMaterials.material.initialAnalysisResult.draft.id, retained.draft.id);
  const second = createMaterialServiceFixture({ retainGeneratedResults: save });
  const restored = createIngestCheckpointManager({ checkpointData: durable, checkpoint: async patch => { durable = structuredClone(patch); return { ok: true }; } });
  const result = await second.service.ingestMaterial({ entries: [], sources: [{ ...retained.source, ingestActiveUsageTypes: ["公司"] }], drafts: [] },
    material, {}, {}, { checkpointKey: "material", checkpointManager: restored });
  assert.equal(second.getAnalysisCalls(), 0);
  assert.equal(result.skipped, undefined);
  assert.equal(result.draft.id, retained.draft.id);
  assert.equal(result.source.id, retained.source.id);
  assert.ok(second.calls.some(call => call[1] === "maybeSupplementNewCompanyFinancing"), "unfinished supplement must still run");
  assert.ok(durable.ingestMaterials.material.analysisResult);
});

test("checkpoint source cannot replace an unrelated active duplicate", async () => {
  const { buildSourceFingerprint } = require("../ingest-pipeline/source-draft-builder.js");
  const material = { title: "Acme", text: "source", path: "https://example.test/conflict" };
  const fixture = createMaterialServiceFixture();
  await assert.rejects(fixture.service.ingestMaterial({ entries: [], drafts: [],
    sources: [{ id: "other-source", sourceFingerprint: buildSourceFingerprint(material), ingestActiveUsageTypes: ["公司"] }] },
  material, {}, {}, { checkpointKey: "material", checkpointManager: { getMaterial: () => ({ initialAnalysisResult: {
    source: { id: "original-source" }, draft: { id: "original-draft" }
  } }) } }), { code: "INGEST_ANALYSIS_SOURCE_CONFLICT" });
  assert.equal(fixture.getAnalysisCalls(), 0);
});


test("targeted supplement after initial analysis recovery keeps the original source identity", async () => {
  const fixture = createMaterialServiceFixture({ supplementalChanged: true });
  const initialAnalysisResult = { source: { id: "src-before-restart" },
    draft: { id: "draft-initial", type: "公司", title: "Acme", sections: {}, sourceIds: ["src-before-restart"] },
    title: "Acme", cleanedText: "saved", createdAt: "2026-09-29T00:00:00Z" };
  const result = await fixture.service.ingestMaterial({ entries: [], sources: [], drafts: [] }, { title: "Acme", text: "source" }, {}, {},
    { checkpointKey: "material", checkpointManager: { getMaterial: () => ({ initialAnalysisResult }), patchMaterial: async () => {} } });
  assert.equal(fixture.getAnalysisCalls(), 1, "only the targeted supplement may call analysis");
  assert.equal(fixture.calls.some(call => call[1] === "analyzeAndBuildDraft"), false);
  assert.equal(fixture.calls.some(call => call[1] === "reanalyzeAfterFinancingSupplement"), true);
  assert.equal(result.draft.id, "draft-initial");
  assert.equal(result.source.id, "src-before-restart");
  assert.deepEqual(result.draft.sourceIds, ["src-before-restart"]);
});
