const assert = require("node:assert/strict");
const test = require("node:test");

const { createCompanyMaterialAnalysisService } = require("../company/ai/company-material-analysis-service.js");

function createService(overrides = {}) {
  const fallback = {
    title: "本地标题",
    type: "公司",
    summary: "本地摘要",
    companyIntro: "本地公司介绍",
    sections: { CEO: "本地 CEO" },
    formattedSections: { old: true },
    confidence: "0.5",
    engine: "local"
  };
  return {
    fallback,
    service: createCompanyMaterialAnalysisService({
      getModelConfig: () => ({ requiresApiKey: true, apiKey: "", model: "model", baseUrl: "https://api.example.com" }),
      appendAuditEvent: async () => {},
      buildSystemPrompt: () => "system",
      buildModelInput: async (material) => material.text,
      analyzeLocally: () => ({ ...fallback }),
      normalizeResult: (value) => value,
      normalizeType: (value) => value,
      isAbortError: (error) => error?.name === "AbortError",
      signalWithTimeout: () => ({ signal: undefined, clear() {} }),
      modelRequestUrl: () => "https://api.example.com/chat/completions",
      parseJsonObject: (value) => JSON.parse(value),
      getRuntimeValue: () => "",
      ...overrides
    })
  };
}

test("company material analysis returns local fallback without credentials or text", async () => {
  let fetches = 0;
  const { service, fallback } = createService({ fetchImpl: async () => { fetches += 1; } });
  const empty = await service.analyzeMaterial({ title: "empty", text: "" });
  const unavailable = await service.analyzeMaterial({ title: "body", text: "中文正文" });
  assert.deepEqual(empty.sections, fallback.sections);
  assert.equal(empty.generationState.status, "incomplete");
  assert.equal(empty.generationState.reason, "empty_material");
  assert.deepEqual(unavailable.sections, fallback.sections);
  assert.equal(unavailable.generationState.status, "incomplete");
  assert.equal(unavailable.generationState.semanticFallback, true);
  assert.equal(unavailable.generationState.reason, "model_credentials_unavailable");
  assert.equal(fetches, 0);
});

test("company material whole analysis records progress usage and normalized model output", async () => {
  const progress = [];
  const audits = [];
  const requests = [];
  let clears = 0;
  const { service } = createService({
    getModelConfig: () => ({ requiresApiKey: false, model: "model", provider: "openai" }),
    getRuntimeValue: (key) => ({ DEEPSEEK_ANALYSIS_TIMEOUT_MS: "1234", RAG_MODEL_INPUT_TIMEOUT_MS: "4321", DEEPSEEK_PROGRESSIVE_FIELDS: "0" })[key] || "",
    signalWithTimeout: (_signal, timeoutMs) => ({ signal: undefined, clear: () => { clears += 1; }, timeoutMs }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        json: async () => ({
          usage: { input_tokens: 3, output_tokens: 2 },
          choices: [{ message: { content: JSON.stringify({
            title: "模型标题",
            type: "行业",
            summary: "模型摘要",
            companyIntro: "模型介绍",
            sections: { 观点: "模型观点" },
            formattedSections: { table: true },
            confidence: "0.9"
          }) } }]
        })
      };
    }
  });
  const result = await service.analyzeMaterial({ title: "资料", text: "中文资料正文" }, {
    reportProgress: (event) => progress.push(event)
  });
  assert.equal(result.engine, "deepseek");
  assert.equal(result.title, "模型标题");
  assert.deepEqual(result.sections, { 观点: "模型观点" });
  assert.equal(requests[0].url, "https://api.example.com/chat/completions");
  const requestBody = JSON.parse(requests[0].options.body);
  assert.equal(requestBody.model, "model");
  assert.match(requestBody.messages[1].content, /StartupResearch 公开公司样本/);
  assert.match(requestBody.messages[1].content, /不是目标公司的事实来源/);
  assert(progress.some((event) => event.stage === "rag-build"));
  assert(progress.some((event) => event.stage === "ai-analysis"));
  assert(audits.some((event) => event.type === "model.deepseek.success"));
  assert(clears >= 1);
});

test("company material whole analysis protects fallback fields from invalid model shapes and transaction terms", async () => {
  const { service } = createService({
    getModelConfig: () => ({ requiresApiKey: false, model: "model" }),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({
        type: "",
        companyIntro: "受让老股并约定反稀释、优先清算权等主要条款 Key Terms",
        sections: "bad",
        formattedSections: null,
        confidence: ""
      }) } }] })
    })
  });
  const result = await service.analyzeMaterial({ title: "资料", text: "中文资料正文" });
  assert.equal(result.type, "公司");
  assert.equal(result.companyIntro, "本地公司介绍");
  assert.deepEqual(result.sections, { CEO: "本地 CEO" });
  assert.deepEqual(result.formattedSections, { old: true });
  assert.equal(result.confidence, "0.5");
});

test("company material whole analysis audits HTTP fallback and reports local continuation", async () => {
  const progress = [];
  const audits = [];
  const { service, fallback } = createService({
    getModelConfig: () => ({ requiresApiKey: false, model: "model" }),
    fetchImpl: async () => ({ ok: false, status: 503 }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  const result = await service.analyzeMaterial({ title: "资料", text: "中文资料正文" }, {
    reportProgress: (event) => progress.push(event)
  });
  assert.deepEqual(result.sections, fallback.sections);
  assert.equal(result.generationState.status, "incomplete");
  assert.equal(result.generationState.semanticFallback, true);
  assert.equal(result.generationState.reason, "model_request_failed");
  assert(progress.some((event) => event.stage === "ai-analysis-fallback"));
  assert(audits.some((event) => event.type === "model.deepseek.fallback"));
});

test("company material whole analysis propagates caller cancellation", async () => {
  const aborted = new Error("cancelled");
  aborted.name = "AbortError";
  const controller = new AbortController();
  controller.abort(aborted);
  const signal = controller.signal;
  const { service } = createService({
    getModelConfig: () => ({ requiresApiKey: false, model: "model" }),
    signalWithTimeout: () => ({ signal, clear() {} }),
    fetchImpl: async () => assert.fail("cancelled analysis must not call model")
  });
  await assert.rejects(service.analyzeMaterial({ title: "资料", text: "中文资料正文" }, { signal }), (error) => error === aborted);
});


test("whole model checkpoint failure keeps model content and persists warnings on source and draft", async () => {
  const { buildSourceRecord, buildDraftRecord } = require("../ingest-pipeline/source-draft-builder.js");
  const { service } = createService({ getModelConfig: () => ({ requiresApiKey: false, model: "m" }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
      title: "模型标题", type: "公司", companyIntro: "已经生成的真实正文", sections: { 核心业务: "模型业务" }
    }) } }] }) }) });
  const material = { title: "资料", text: "中文资料正文" };
  const analysis = await service.analyzeMaterial(material, { jobId: "job", checkpoint: async () => ({ ok: false, error: "checkpoint unavailable" }) });
  assert.equal(analysis.companyIntro, "已经生成的真实正文"); assert.equal(analysis.engine, "deepseek");
  assert.equal(analysis.generationState, undefined);
  assert.match(analysis.modelCheckpointWarnings[0].error, /checkpoint unavailable/);
  const common = { material, options: {}, analysis, sourceId: "source", title: analysis.title, type: "公司", sections: analysis.sections };
  const source = buildSourceRecord(common), draft = buildDraftRecord({ ...common, draftId: "draft" });
  assert.deepEqual(source.modelCheckpointWarnings, analysis.modelCheckpointWarnings);
  assert.deepEqual(draft.modelCheckpointWarnings, analysis.modelCheckpointWarnings);
});

test("whole analysis reuses a model response after a lost checkpoint acknowledgement", async () => {
  let saved, fetches = 0;
  const { service } = createService({ getModelConfig: () => ({ requiresApiKey: false, model: "m" }),
    fetchImpl: async () => { fetches++; return { ok: true, json: async () => ({ choices: [{ message: {
      content: JSON.stringify({ title: "模型标题", type: "公司", sections: { 核心业务: "保留正文" } })
    } }] }) }; } });
  const material = { title: "资料", text: "中文资料正文" };
  const first = await service.analyzeMaterial(material, { jobId: "job", checkpoint: async patch => { saved = structuredClone(patch); throw new Error("lost acknowledgement"); } });
  assert.equal(first.sections.核心业务, "保留正文"); assert.ok(first.modelCheckpointWarnings.length);
  const restored = await service.analyzeMaterial(material, { jobId: "job", checkpointData: saved,
    checkpoint: async () => assert.fail("saved response must not be replaced") });
  assert.equal(restored.sections.核心业务, "保留正文"); assert.equal(restored.modelCheckpointWarnings, undefined);
  assert.equal(fetches, 1);
});

test("whole analysis retains generated content and checkpoint replay when success audit and progress fail", async () => {
  let fetches = 0, saved = {};
  const { service } = createService({
    getModelConfig: () => ({ requiresApiKey: false, model: "model" }),
    getRuntimeValue: key => key === "DEEPSEEK_PROGRESSIVE_FIELDS" ? "0" : "",
    appendAuditEvent: type => {
      if (type === "model.deepseek.success") throw new Error("success audit unavailable");
      return Promise.resolve();
    },
    fetchImpl: async () => { fetches++; return { ok: true, json: async () => ({
      choices: [{ message: { content: JSON.stringify({ title: "真实模型正文", sections: { CEO: "来源确认的 CEO" } }) } }]
    }) }; }
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await service.analyzeMaterial({ title: "资料", text: "中文证据正文" }, {
      jobId: "stable", checkpointData: structuredClone(saved),
      checkpoint: async patch => { saved = { ...saved, ...structuredClone(patch) }; return { ok: true }; },
      reportProgress: async () => { throw new Error("progress unavailable"); }
    });
    assert.equal(result.engine, "deepseek");
    assert.equal(result.title, "真实模型正文");
    assert.equal(result.sections.CEO, "来源确认的 CEO");
    assert(result.modelCheckpointWarnings.some(w => w.code === "COMPANY_ANALYSIS_AUDIT_FAILED"));
    assert(result.modelCheckpointWarnings.some(w => w.code === "COMPANY_ANALYSIS_PROGRESS_FAILED"));
    assert.equal(result.generationState?.semanticFallback, undefined);
  }
  assert.equal(fetches, 1);
});

test("failed request retains explicit local fallback when fallback audit and progress fail", async () => {
  const { service } = createService({
    getModelConfig: () => ({ requiresApiKey: false, model: "model" }),
    appendAuditEvent: async type => { if (type === "model.deepseek.fallback") throw new Error("audit offline"); },
    fetchImpl: async () => ({ ok: false, status: 401 })
  });
  const result = await service.analyzeMaterial({ title: "资料", text: "中文资料正文" }, {
    reportProgress: () => { throw new Error("progress offline"); }
  });
  assert.equal(result.generationState.reason, "model_request_failed");
  assert.equal(result.generationState.semanticFallback, true);
  assert(result.modelCheckpointWarnings.some(w => w.code === "COMPANY_ANALYSIS_AUDIT_FAILED"));
});

test("analysis retains prior material checkpoint warnings even when credentials are unavailable", async () => {
  const { service } = createService();
  const warning = { code: "MODEL_RESULT_CHECKPOINT_UNCONFIRMED", error: "source checkpoint failed" };
  const material = { title: "资料", text: "中文正文", modelCheckpointWarnings: [warning] };
  const result = await service.analyzeMaterial(material);
  assert.deepEqual(result.modelCheckpointWarnings, [warning]);
  result.modelCheckpointWarnings[0].error = "changed";
  assert.equal(material.modelCheckpointWarnings[0].error, "source checkpoint failed");
});
