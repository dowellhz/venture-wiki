"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  collectVerifiableSourceEvidence,
  collectStructuredLocationEvidence,
  createFinancingPostGenerationRoutingService
} = require("../radar-company/financing-post-generation-routing-service.js");
const { buildCandidateSemanticNormalizationPrompt } = require("../radar-company/financing-discovery-prompts.js");

test("post-generation routing archives a grounded overseas candidate and retains its draft", async () => {
  const candidate = {
    id: "candidate_higgsfield",
    companyName: "Higgsfield",
    sourceText: "Higgsfield完成融资。",
    autoIngestStatus: "running",
    autoIngestJobId: "job_higgsfield"
  };
  const draft = {
    id: "draft_higgsfield",
    title: "Higgsfield",
    lifecycleStatus: "草稿",
    sourceIds: ["source_higgsfield"],
    companyIntroData: { basicInfo: { "总部地址": "美国旧金山" } },
    companyIntro: "公司基本信息\n总部地址：美国旧金山\nHiggsfield 是一家生成式视频公司。",
    sections: { "公司简介": "Higgsfield 是一家生成式视频公司。" }
  };
  const candidateWrites = [];
  const draftWrites = [];
  const service = createFinancingPostGenerationRoutingService({
    normalizeCandidate: async (prepared) => {
      assert.match(prepared.sourceText, /Higgsfield 总部位于美国旧金山/);
      assert.equal(prepared.routingEvidenceHint, "总部地址：美国旧金山");
      return {
        ...prepared,
        semanticNormalization: { status: "confirmed" },
        entityRouting: {
          status: "grounded",
          targetLibrary: "overseas",
          countryOrRegion: "美国",
          evidenceQuote: "Higgsfield 总部位于美国旧金山",
          confidence: 0.97
        }
      };
    },
    readDraftById: async () => draft,
    readSourcesByIds: async () => [{
      id: "source_higgsfield",
      url: "https://example.com/higgsfield",
      parsedText: "Higgsfield 总部位于美国旧金山，并于本轮完成融资。"
    }],
    writeDraftRecord: async (value) => {
      draftWrites.push(value);
      return { ok: true };
    },
    persistCandidate: async (_candidate, patch) => candidateWrites.push(patch),
    appendAuditEvent: async () => {},
    now: () => new Date("2026-08-17T04:00:00.000Z")
  });

  const result = await service.routeRetainedDraftCandidate(candidate, {
    draftId: draft.id,
    jobId: "job_higgsfield"
  }, { aiEntityRoutingMinConfidence: 0.85 });

  assert.equal(result.routed, true);
  assert.equal(candidateWrites.length, 2);
  assert.equal(candidateWrites[0].entityRoutingReview.status, "running");
  assert.equal(candidateWrites[1].status, "已归档");
  assert.equal(candidateWrites[1].autoIngestStatus, "suppressed");
  assert.equal(candidateWrites[1].autoIngestDraftId, draft.id);
  assert.equal(candidateWrites[1].workflow.stage, "archived");
  assert.equal(draftWrites.length, 1);
  assert.equal(draftWrites[0].lifecycleStatus, "已归档");
  assert.equal(draftWrites[0].archiveReason, "semantic-overseas-company");
  assert.equal(draftWrites[0].companyIntro, draft.companyIntro);
});

test("post-generation routing does not spend an AI call without a structured location", async () => {
  let normalizationCalls = 0;
  const service = createFinancingPostGenerationRoutingService({
    normalizeCandidate: async (candidate) => {
      normalizationCalls += 1;
      return candidate;
    },
    readDraftById: async () => ({
      id: "draft_domestic",
      companyIntro: "这是一家芯片设计公司。"
    })
  });

  const result = await service.routeRetainedDraftCandidate({ companyName: "测试公司" }, {
    draftId: "draft_domestic"
  });

  assert.equal(result.routed, false);
  assert.equal(result.disposition, "unknown");
  assert.equal(result.reason, "structured-location-missing");
  assert.equal(normalizationCalls, 0);
});

test("post-generation routing does not treat the generated location itself as verifiable evidence", async () => {
  let normalizationCalls = 0;
  const service = createFinancingPostGenerationRoutingService({
    normalizeCandidate: async (candidate) => {
      normalizationCalls += 1;
      return candidate;
    },
    readDraftById: async () => ({
      id: "draft_unverified",
      companyIntroData: { basicInfo: { "总部地址": "美国纽约" } },
      companyIntro: "总部地址：美国纽约"
    }),
    readSourcesByIds: async () => []
  });

  const result = await service.routeRetainedDraftCandidate({ companyName: "未核验公司" }, {
    draftId: "draft_unverified"
  });

  assert.equal(result.routed, false);
  assert.equal(result.disposition, "unknown");
  assert.equal(result.reason, "source-evidence-missing");
  assert.equal(normalizationCalls, 0);
});

test("post-generation routing confirms a grounded domestic draft before approval", async () => {
  const persisted = [];
  const service = createFinancingPostGenerationRoutingService({
    normalizeCandidate: async (candidate) => ({
      ...candidate,
      semanticNormalization: { status: "confirmed" },
      entityRouting: {
        status: "grounded",
        targetLibrary: "domestic",
        countryOrRegion: "中国",
        evidenceQuote: "测试公司总部位于中国杭州",
        confidence: 0.96
      }
    }),
    readDraftById: async () => ({
      id: "draft_domestic",
      sourceIds: ["source_domestic"],
      companyIntroData: { basicInfo: { 总部地址: "中国杭州" } }
    }),
    readSourcesByIds: async () => [{
      url: "https://example.com/domestic",
      parsedText: "测试公司总部位于中国杭州，是一家企业软件公司。"
    }],
    persistCandidate: async (_candidate, patch) => persisted.push(patch),
    appendAuditEvent: async () => {}
  });

  const result = await service.routeRetainedDraftCandidate({
    id: "candidate_domestic",
    companyName: "测试公司"
  }, { draftId: "draft_domestic", jobId: "job_domestic" }, {
    aiEntityRoutingMinConfidence: 0.85
  });

  assert.equal(result.disposition, "domestic");
  assert.equal(result.routed, false);
  assert.equal(persisted.at(-1).entityRouting.targetLibrary, "domestic");
  assert.equal(persisted.at(-1).autoIngestDraftId, "draft_domestic");
});

test("post-generation routing reuses grounded domestic evidence after its review budget is exhausted", async () => {
  const persisted = [];
  let normalizationCalls = 0;
  const service = createFinancingPostGenerationRoutingService({
    normalizeCandidate: async () => { normalizationCalls += 1; },
    readDraftById: async () => ({
      id: "draft_reuse_domestic",
      sourceIds: ["source_reuse_domestic"],
      companyIntroData: { basicInfo: { "注册地址": "上海市浦东新区" } }
    }),
    readSourcesByIds: async () => [{
      url: "https://example.com/domestic-company",
      parsedText: "注册地址位于上海市浦东新区秀浦路2388号10幢3层"
    }],
    persistCandidate: async (_candidate, patch) => persisted.push(patch),
    appendAuditEvent: async () => {}
  });
  const candidate = {
    id: "candidate_reuse_domestic",
    companyName: "国内公司",
    semanticNormalization: { status: "confirmed" },
    entityRouting: {
      status: "grounded",
      targetLibrary: "domestic",
      countryOrRegion: "上海市浦东新区",
      evidenceQuote: "注册地址位于上海市浦东新区秀浦路2388号10幢3层",
      confidence: 0.9
    },
    entityRoutingReview: { attempts: 2, maxAttempts: 2, status: "budget_exhausted" }
  };

  const result = await service.routeRetainedDraftCandidate(candidate, {
    draftId: "draft_reuse_domestic",
    jobId: "job_reuse_domestic"
  }, { aiEntityRoutingMinConfidence: 0.85 });
  const exhaustedCandidate = {
    ...candidate,
    entityRoutingReview: {
      ...persisted[0].entityRoutingReview,
      attempts: 2,
      status: "budget_exhausted"
    }
  };
  const retried = await service.routeRetainedDraftCandidate(exhaustedCandidate, {
    draftId: "draft_reuse_domestic",
    jobId: "job_reuse_domestic"
  }, { aiEntityRoutingMinConfidence: 0.85 });

  assert.equal(result.disposition, "domestic");
  assert.equal(retried.disposition, "domestic");
  assert.equal(normalizationCalls, 0);
  assert.equal(persisted.length, 2);
  assert.equal(persisted[1].entityRoutingReview.status, "evaluated");
  assert.equal(persisted[1].entityRoutingReview.attempts, 2);
  assert.equal(persisted[1].autoIngestDraftId, "draft_reuse_domestic");
});

test("structured location evidence supports exact labeled text as a deterministic fallback", () => {
  const evidence = collectStructuredLocationEvidence({
    companyIntro: "公司基本信息\n- 注册地: 新加坡\n总部地址：新加坡"
  });

  assert.deepEqual(evidence, ["注册地：新加坡", "总部地址：新加坡"]);
});

test("routing reads archived crawler bodies with their own URLs and excludes unrelated pages", () => {
  const evidence = collectVerifiableSourceEvidence({}, [{
    id: "source_bundle",
    publicPages: [
      { url: "https://example.com/company", rawText: "测试公司总部位于中国杭州，已完成本轮融资并扩大研发团队。", fullText: true },
      { url: "https://example.com/unrelated", rawText: "无关公司总部位于美国纽约，已完成融资并扩大研发团队。", entityRelevant: false },
      { url: "https://example.com/search", searchSummary: "搜索摘要不是已抓取的网页正文，不可用于确认主体所在地。" }
    ],
    data: { publicPages: [{ url: "https://example.com/announcement", rawMarkdown: "测试公司注册地为中国杭州市，本轮融资资金用于产品研发和市场拓展。" }] }
  }], []);
  assert.match(evidence, /来源：https:\/\/example.com\/company/);
  assert.match(evidence, /总部位于中国杭州/);
  assert.match(evidence, /来源：https:\/\/example.com\/announcement/);
  assert.match(evidence, /注册地为中国杭州市/);
  assert.doesNotMatch(evidence, /无关公司|搜索摘要/);
});

test("routing source budget survives the semantic prompt boundary", () => {
  const evidence = collectVerifiableSourceEvidence({}, [{
    url: "https://example.com/financing", parsedText: "融资业务材料".repeat(500),
    publicPages: [{ url: "https://example.com/location", rawText: "测试公司总部位于中国杭州，本轮融资将用于研发和团队建设。" }]
  }], []);
  assert.ok(evidence.indexOf("总部位于中国杭州") > 2400);
  const prompt = buildCandidateSemanticNormalizationPrompt({ companyName: "测试公司", sourceText: evidence });
  assert.match(prompt, /总部位于中国杭州/);
  const bounded = collectVerifiableSourceEvidence({}, [{ parsedText: "正文".repeat(10000) }], []);
  assert.equal(bounded.length, 12000);
});
