const assert = require("node:assert/strict");
const test = require("node:test");

const {
  applySupportedFinancingFacts,
  buildCombinedSourceText,
  createManualEvidenceUrlService,
  isUsableManualEvidencePage,
  parseCombinedSourceText
} = require("../radar-company/manual-evidence-url-service.js");

function readyEvaluation(pages) {
  const primary = pages.at(-1);
  return {
    version: 1, status: "succeeded", method: "ai", model: "mock", evaluatedAt: "2026-07-15T00:00:00.000Z",
    companyMatch: true,
    businessDefinition: { supported: true, fact: "桌面级 CNC 企业", evidence: "桌面级 CNC 企业奇塑科技", sourceUrl: primary.url },
    financingFacts: {
      round: { supported: true, value: "天使轮", evidence: "完成天使轮融资", sourceUrl: primary.url },
      amount: { supported: true, value: "近亿元", evidence: "完成近亿元融资", sourceUrl: primary.url }
    },
    financingFactCount: 2,
    supportingSourceUrls: [primary.url],
    rejectedSources: [], missing: [], confidence: 0.95, ready: true
  };
}

test("manual evidence service merges prior evidence and promotes the best current source", async () => {
  const priorPages = [{ url: "https://old.test", title: "旧来源", text: "奇塑科技融资旧来源正文，包含足够长度但信息相对有限。".repeat(3), length: 81 }];
  let evaluatedPages = [];
  let storedText = "";
  let storedConfig = {};
  const service = createManualEvidenceUrlService({
    sourceDir: "/tmp/financing-radar-sources",
    readFile: async () => buildCombinedSourceText(priorPages),
    crawlerService: {
      fetchPublicPage: async (url) => ({ url, title: "36氪完整报道", text: "桌面级 CNC 企业奇塑科技正在搭建 AI 自主决策的柔性工厂，并完成近亿元天使轮融资。".repeat(3) })
    },
    evidenceEvaluator: { evaluate: async (_candidate, pages) => { evaluatedPages = pages; return readyEvaluation(pages); } },
    storeRadarCandidateSourceText: async (_candidate, text, config) => {
      storedText = text;
      storedConfig = config;
      return { ref: "financing-radar-sources/next.txt", truncated: false };
    },
    now: () => new Date("2026-07-15T00:00:00.000Z")
  });

  const result = await service.supplementCandidateEvidence({
    id: "candidate_1",
    companyName: "奇塑科技",
    sourceTextRef: "financing-radar-sources/old.txt",
    sourceEvidenceHydrationAttempts: 3,
    autoIngestStatus: "failed",
    autoIngestDisposition: "final"
  }, { urls: ["https://36kr.test"] }, { candidateSourcePreviewChars: 800 });

  assert.equal(result.ready, true);
  assert.equal(evaluatedPages.length, 2);
  assert.equal(result.candidate.sourceUrl, "https://36kr.test/");
  assert.equal(result.candidate.sourceEvidenceHydrationAttempts, 3);
  assert.equal(result.candidate.manualEvidenceEvaluation.ready, true);
  assert.equal(result.candidate.round, "天使轮");
  assert.equal(result.candidate.amount, "近亿元");
  assert.equal(result.candidate.workflow.stage, "ready_for_ingest");
  assert.match(result.candidate.sourceText, /公司业务/);
  assert.ok(storedText.indexOf("36氪完整报道") < storedText.indexOf("旧来源"));
  assert.equal(storedConfig.candidateSourceTextChars, 20000);
});

test("manual evidence service replaces stale financing fields and clears unsupported claims", () => {
  const corrected = applySupportedFinancingFacts({
    financingDate: "2026-08-03",
    round: "战略投资",
    amount: "估值百亿元",
    investors: "错误投资方"
  }, {
    status: "succeeded",
    companyMatch: true,
    financingFacts: {
      date: { supported: true, value: "2026-07-20" },
      round: { supported: true, value: "A轮" },
      amount: { supported: false, value: "" },
      investors: { supported: true, value: "海通创意、华金资本" }
    }
  });

  assert.deepEqual(corrected, {
    financingDate: "2026-07-20",
    round: "A轮",
    amount: "",
    investors: "海通创意、华金资本"
  });
});

test("ready supplemental evidence does not renew spent ingest or hydration budgets", async () => {
  const service = createManualEvidenceUrlService({
    crawlerService: { fetchPublicPage: async url => ({ url, title: "融资报道", text: "桌面级 CNC 企业奇塑科技完成近亿元天使轮融资。".repeat(10) }) },
    evidenceEvaluator: { evaluate: async (_candidate, pages) => readyEvaluation(pages) },
    storeRadarCandidateSourceText: async () => ({ ref: "new-evidence", truncated: false }),
    now: () => new Date("2026-09-28T00:00:00Z")
  });
  const candidate = { id: "candidate", companyName: "奇塑科技", autoIngestAttempts: 4,
    sourceEvidenceHydrationAttempts: 3, autoIngestDraftId: "draft", autoIngestTaskId: "stable-task" };
  const result = await service.supplementCandidateEvidence(candidate, { urls: ["https://news.example/round"] }, { autoIngestMaxAttempts: 4 });
  assert.equal(result.ok, true);
  assert.equal(result.ready, true);
  assert.equal(result.candidate.autoIngestDisposition, "budget-waiting");
  assert.equal(result.candidate.autoIngestAttempts, 4);
  assert.equal(result.candidate.sourceEvidenceHydrationAttempts, 3);
  assert.equal(result.candidate.autoIngestDraftId, "draft");
  assert.equal(result.candidate.autoIngestTaskId, "stable-task");
  assert.equal(result.candidate.sourceTextRef, "new-evidence");
});

test("manual evidence service rejects wait pages before semantic evaluation", () => {
  assert.equal(isUsableManualEvidencePage({ title: "请稍候 - BOSS直聘" }, "请稍候", {}), false);
  assert.equal(isUsableManualEvidencePage({ title: "融资报道" }, "奇塑科技完成近亿元天使轮融资，并介绍了桌面级 CNC 产品与柔性制造业务。".repeat(3), {}), true);
});

test("manual evidence combined source format can be read for later submissions", () => {
  const pages = [{ url: "https://one.test", title: "来源一", text: "完整正文", length: 4 }];
  assert.deepEqual(parseCombinedSourceText(buildCombinedSourceText(pages)), pages);
});

test("manual evidence parser restores persisted bundles after source storage compacts whitespace", () => {
  const pages = [
    { url: "https://one.test", title: "来源 一", text: "第一段 完整正文", length: 8 },
    { url: "https://two.test", title: "来源二", text: "第二段正文", length: 5 }
  ];
  const persisted = buildCombinedSourceText(pages).replace(/\s+/g, " ").trim();

  assert.deepEqual(parseCombinedSourceText(persisted), pages);
});

test("manual evidence parser reads legacy inline bundles without a body marker", () => {
  const persisted = "[补充来源1] 36氪融资报道 URL：https://36kr.com/p/example 奇塑科技完成近亿元天使轮融资。";

  assert.deepEqual(parseCombinedSourceText(persisted), [{
    url: "https://36kr.com/p/example",
    title: "36氪融资报道",
    text: "奇塑科技完成近亿元天使轮融资。",
    length: 15
  }]);
});

test("manual evidence forwards execution context and stops fetching after cancellation", async () => {
  const controller = new AbortController(); const context = { signal: controller.signal, modelCallBudget: { marker: true } };
  let evaluations = 0; const fetched = [];
  const service = createManualEvidenceUrlService({ crawlerService: { fetchPublicPage: async (url, options) => {
    fetched.push(url); assert.equal(options.signal, controller.signal);
    if (url.includes("second")) controller.abort();
    return { url, text: "公司融资与业务来源正文".repeat(20) };
  } }, evidenceEvaluator: { evaluate: async () => { evaluations++; } } });
  await assert.rejects(service.supplementCandidateEvidence({}, { urls: ["https://first.test", "https://second.test", "https://third.test"] }, {}, context), error => {
    assert.equal(error.name, "AbortError"); assert.equal(error.partialEvidence.pages.length, 2);
    assert.equal(error.partialEvidence.pages[1].url, "https://second.test/"); return true;
  });
  assert.equal(fetched.length, 2); assert.equal(evaluations, 0);
  const supplied = { modelCallBudget: { marker: true } };
  const evaluating = createManualEvidenceUrlService({ readFile: async () => buildCombinedSourceText([{ url: "https://first.test", text: "来源正文" }]),
    sourceDir: "/tmp/financing-radar-sources", storeRadarCandidateSourceText: async () => ({ ref: "source", truncated: false }),
    evidenceEvaluator: { evaluate: async (_candidate, pages, _config, execution) => {
      assert.equal(execution, supplied); return readyEvaluation(pages);
    } } });
  assert.equal((await evaluating.reevaluateCandidateEvidence({ sourceTextRef: "financing-radar-sources/s.txt" }, {}, supplied)).ok, true);
});

test("manual evidence reads verified snapshots and rejects mismatched references before model calls", async () => {
  const snapshot = { version: 1, ref: "financing-radar-sources/version.txt" };
  let calls = 0; let reads = 0;
  const pages = [{ url: "https://source.test", text: "已保存的完整业务来源" }];
  const service = createManualEvidenceUrlService({ readSourceSnapshot: async descriptor => {
    assert.deepEqual(descriptor, snapshot); reads++; return buildCombinedSourceText(pages);
  }, readFile: async () => assert.fail("must not use unverified fallback"),
    storeRadarCandidateSourceText: async () => ({ ref: snapshot.ref, snapshot, truncated: false }),
    evidenceEvaluator: { evaluate: async () => { calls++; return readyEvaluation(pages); } } });
  const candidate = { sourceTextRef: snapshot.ref, sourceTextSnapshot: snapshot };
  const result = await service.reevaluateCandidateEvidence(candidate);
  assert.deepEqual(result.candidate.sourceTextSnapshot, snapshot); assert.equal(result.candidate.sourceTextTruncated, false);
  assert.equal(calls, 1); assert(reads > 0);
  await assert.rejects(service.reevaluateCandidateEvidence({ ...candidate, sourceTextRef: "changed" }), /引用不一致/);
  assert.equal(calls, 1);
});

test("manual evidence persists and acknowledges prepared sources before model evaluation", async () => {
  const events = []; const snapshot = { version: 1, ref: "financing-radar-sources/prepared.txt" };
  const service = createManualEvidenceUrlService({ crawlerService: { fetchPublicPage: async url => ({ url, text: "有效来源正文".repeat(40) }) },
    storeRadarCandidateSourceText: async () => { events.push("source"); return { ref: snapshot.ref, snapshot, truncated: false }; },
    evidenceEvaluator: { evaluate: async () => { events.push("model"); throw new Error("model unavailable"); } } });
  const candidate = { autoIngestTaskId: "original", autoIngestDraftId: "draft" };
  const context = { persistPreparedEvidence: async saved => {
    events.push("candidate"); assert.equal(saved.autoIngestTaskId, "original"); assert.equal(saved.autoIngestDraftId, "draft");
    assert.deepEqual(saved.sourceTextSnapshot, snapshot); assert.equal(saved.manualEvidenceEvaluationStatus, "pending"); return { ok: true };
  } };
  await assert.rejects(service.supplementCandidateEvidence(candidate, { urls: ["https://source.test"] }, {}, context), error => {
    assert.equal(error.message, "model unavailable"); assert.deepEqual(error.preparedEvidence.candidate.sourceTextSnapshot, snapshot); return true;
  });
  assert.deepEqual(events, ["source", "candidate", "model"]);
  events.length = 0;
  await assert.rejects(service.supplementCandidateEvidence(candidate, { urls: ["https://source.test"] }, {}, {
    persistPreparedEvidence: async () => ({ ok: false, error: "lease lost" })
  }), /lease lost/);
  assert.deepEqual(events, ["source"]);
});

test("manual evidence resumes confirmed URLs after a later fetch is interrupted", async () => {
  let progress, current = { id: "candidate", companyName: "公司" }; const snapshots = new Map(); const calls = [];
  const create = abort => createManualEvidenceUrlService({
    readSourceSnapshot: async snapshot => snapshots.get(snapshot.ref),
    crawlerService: { fetchPublicPage: async url => {
      calls.push(url);
      if (abort && url.includes("two")) throw Object.assign(new Error("worker stopped"), { name: "AbortError" });
      return { url, text: `公司来源 ${url} `.repeat(20) };
    } },
    storeRadarCandidateSourceText: async (_candidate, text) => {
      const ref = "snapshot-" + text.length; snapshots.set(ref, text);
      return { ref, truncated: false, snapshot: { ref, digest: ref, byteSize: text.length, version: 1 } };
    }, evidenceEvaluator: { evaluate: async (_candidate, pages) => readyEvaluation(pages) }
  });
  const context = () => ({ manualEvidenceProgress: progress, persistEvidenceProgress: async (prepared, checkpoint) => {
    if (prepared) current = prepared; progress = structuredClone(checkpoint); return { ok: true };
  }, persistPreparedEvidence: async prepared => { current = prepared; return { ok: true }; } });
  const input = { urls: ["https://one.test", "https://two.test"] };
  await assert.rejects(create(true).supplementCandidateEvidence(current, input, {}, context()), { name: "AbortError" });
  assert.equal(progress.completed.length, 1); assert(current.sourceTextSnapshot);
  assert.equal((await create(false).supplementCandidateEvidence(current, input, {}, context())).ok, true);
  assert.deepEqual(calls, ["https://one.test/", "https://two.test/", "https://two.test/"]);
});
test("reevaluation persists its request before reading saved sources and rejects unconfirmed requests", async () => {
  const service = createManualEvidenceUrlService({});
  let requested = false;
  const result = await service.reevaluateCandidateEvidence({}, {}, { persistReevaluationRequest: async () => { requested = true; return { ok: true }; } });
  assert.equal(requested, true); assert.equal(result.ok, false);
  await assert.rejects(service.reevaluateCandidateEvidence({}, {}, { persistReevaluationRequest: async () => ({ ok: false, error: "lease lost" }) }), /lease lost/);
});

test("late valid sources are checkpointed after cancellation without another fetch or evaluation", async () => {
  const controller = new AbortController(); let retained, savedText, calls = 0;
  const service = createManualEvidenceUrlService({
    crawlerService: { fetchPublicPage: async url => { calls++; controller.abort(); return { url, text: "有效公司融资来源".repeat(20) }; } },
    storeRadarCandidateSourceText: async (_candidate, text, _config, options) => {
      assert.equal(options.signal, undefined); savedText = text;
      return { ref: "retained", snapshot: { ref: "retained", version: 1 } };
    }, evidenceEvaluator: { evaluate: async () => assert.fail("no model after cancel") }
  });
  const context = { signal: controller.signal, persistEvidenceProgress: async () => ({ ok: true }),
    persistRetainedEvidenceProgress: async (candidate, progress) => { retained = { candidate, progress }; return { ok: true }; } };
  await assert.rejects(service.supplementCandidateEvidence({ id: "c" }, { urls: ["https://one.test", "https://two.test"] }, {}, context), { name: "AbortError" });
  assert.equal(calls, 1); assert.match(savedText, /有效公司融资来源/);
  assert.equal(retained.progress.completed.length, 1); assert.equal(retained.candidate.sourceTextRef, "retained");
  assert.deepEqual(retained.progress.fetchBudget.attempts, ["https://one.test/"]);
});
test("unconfirmed cancellation retention preserves its failure alongside the partial source", async () => {
  const controller = new AbortController();
  const service = createManualEvidenceUrlService({
    crawlerService: { fetchPublicPage: async url => { controller.abort(); return { url, text: "有效融资正文".repeat(30) }; } },
    storeRadarCandidateSourceText: async () => ({ ref: "unconfirmed", snapshot: { ref: "unconfirmed" } })
  });
  await assert.rejects(service.supplementCandidateEvidence({ id: "c" }, { urls: ["https://one.test"] }, {}, {
    signal: controller.signal, persistEvidenceProgress: async () => ({ ok: true }),
    persistRetainedEvidenceProgress: async () => ({ ok: false, error: "lease changed" })
  }), error => { assert.equal(error.retentionError, "lease changed"); assert.equal(error.partialEvidence.pages.length, 1); return true; });
});
