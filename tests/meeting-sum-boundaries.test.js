"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  buildMeetingSumReportId,
  normalizeClaim,
  normalizeCoverage,
  normalizeIdentity,
  normalizeMeetingSumRequest,
  normalizeReportSections,
  normalizeSource,
  validateMeetingSumRequest
} = require("../meeting-sum/meeting-sum-contract.js");
const {
  createMeetingSumDocumentSourceService,
  normalizePages
} = require("../meeting-sum/meeting-sum-document-source-service.js");
const {
  batchPages,
  createMeetingSumModelService,
  validateSynthesizedSections
} = require("../meeting-sum/meeting-sum-model-service.js");
const {
  createMeetingSumQualityGateService
} = require("../meeting-sum/meeting-sum-quality-gate-service.js");
const {
  createMeetingSumQualityRepairRunner,
  reportFingerprint
} = require("../meeting-sum/meeting-sum-quality-repair-runner.js");
const {
  AnalyzeDocumentStep,
  AnalyzeResearchStep,
  ExtractDocumentStep,
  PersistReportStep,
  RunAgenticResearchStep,
  RunResearchStep,
  ValidateRequestStep,
  failedResearchCoverage,
  mergeResearchPages
} = require("../meeting-sum/meeting-sum-pipeline.js");

const NOW = "2026-07-29T00:00:00.000Z";

test("meeting-sum pipeline merges agentic hydrated sources and preserves resume context", async () => {
  let received = null;
  const step = new RunAgenticResearchStep({
    agenticResearchService: {
      isEnabled: () => true,
      research: async (context) => {
        received = context;
        return Result.ok({
          value: {
            pages: [{
              id: "agentic-paper",
              url: "https://paper.example/ipl",
              title: "IPL Paper",
              text: "论文原文".repeat(100),
              bodyAvailable: true
            }],
            threadId: "thread-1",
            discoveredSourceCount: 1,
            hydratedSourceCount: 1
          }
        });
      }
    }
  });
  const checkpoint = async () => {};
  const context = await step.process({
    request: { requestedCompanyName: "无涯智远" },
    document: { pages: [{ page: 1, text: "PDF" }] },
    documentAnalysis: { identity: { canonicalName: "无涯智远" }, claims: [] },
    researchPlan: { queries: [] },
    research: {
      pages: [{
        id: "fixed-noise",
        url: "https://noise.example",
        text: "",
        bodyAvailable: false
      }],
      sources: [],
      failures: []
    },
    checkpoint,
    checkpointData: { openDeepResearch: { threadId: "resume-1" } }
  });

  assert.equal(received.checkpoint, checkpoint);
  assert.equal(received.checkpointData.openDeepResearch.threadId, "resume-1");
  assert.equal(context.research.pages.length, 2);
  assert.equal(context.research.pages.find((page) => page.id === "agentic-paper").bodyAvailable, true);
  assert.equal(context.research.agentic.threadId, "thread-1");
  assert.equal(mergeResearchPages(
    [{ url: "https://same.example", bodyAvailable: false }],
    [{ url: "https://same.example", bodyAvailable: true, text: "正文" }]
  )[0].bodyAvailable, true);
});

test("meeting-sum contract normalizes optional source, identity, claim and report shapes", () => {
  const request = normalizeMeetingSumRequest({
    file: {
      name: " nested.pdf ",
      contentType: "APPLICATION/PDF",
      stagedPath: " /tmp/nested.pdf "
    },
    requestId: "req-explicit",
    meetingAt: "invalid",
    instructions: "研究 无涯智远\n核心技术",
    focusTopics: [" 团队 ", "团队", ""],
    knownFacts: [" 已完成天使轮 ", "已完成天使轮"],
    requestedBy: " alice "
  }, { now: () => NOW });
  assert.equal(request.requestId, "req-explicit");
  assert.equal(request.filename, "nested.pdf");
  assert.equal(request.mime, "application/pdf");
  assert.equal(request.meetingAt, "");
  assert.equal(request.instructions, "研究 无涯智远\n核心技术");
  assert.deepEqual(request.focusTopics, ["团队"]);
  assert.deepEqual(request.knownFacts, ["已完成天使轮"]);
  assert.deepEqual(validateMeetingSumRequest(request), []);
  assert.deepEqual(validateMeetingSumRequest({}), [
    "PDF filename is required",
    "meeting-sum only accepts PDF input",
    "PDF data or stagedPath is required"
  ]);

  const claim = normalizeClaim({
    claim: " 收入 100 ",
    claimType: "calculated",
    verificationStatus: "cross_supported",
    value: true,
    currency: "usd",
    periodStart: NOW,
    periodEnd: "bad",
    confidence: 2,
    page: "3",
    sourceIds: ["s1", "s1"],
    conflicts: [{ reason: "金额不一致" }, null]
  }, { fallbackId: "c1", now: () => NOW });
  assert.equal(claim.id, "c1");
  assert.equal(claim.value, true);
  assert.equal(claim.currency, "USD");
  assert.equal(claim.periodEnd, "");
  assert.equal(claim.confidence, 1);
  assert.equal(claim.page, 3);
  assert.deepEqual(claim.sourceRefs, ["s1"]);
  assert.equal(claim.conflicts.length, 1);
  assert.equal(normalizeClaim({ value: Number.POSITIVE_INFINITY }).value, null);
  assert.equal(normalizeClaim({ confidence: -2 }).confidence, 0);

  const source = normalizeSource({
    sourceId: "s1",
    sourceUrl: "https://example.com",
    sourceTitle: "Title",
    sourceName: "Publisher",
    sourceType: "regulatory",
    publishedAt: NOW,
    bodyAvailable: false,
    entityDecision: "accepted",
    authoritativeFor: "funding",
    page: 0
  }, { now: () => NOW });
  assert.equal(source.title, "Title");
  assert.equal(source.publisher, "Publisher");
  assert.equal(source.bodyAvailable, false);
  assert.equal(source.page, null);
  assert.deepEqual(source.authoritativeFor, ["funding"]);
  assert.equal(normalizeCoverage({ domain: "funding", status: "bogus" }).status, "not_mentioned");

  const identity = normalizeIdentity({
    companyName: "星河科技",
    aliases: "Galaxy",
    foundedAt: "2020-01-01",
    candidateNames: ["星河科技", "星河科技"]
  });
  assert.equal(identity.canonicalName, "星河科技");
  assert.deepEqual(identity.aliases, ["Galaxy"]);
  assert.equal(identity.foundedAt, "2020-01-01T00:00:00.000Z");
  assert.deepEqual(identity.candidateNames, ["星河科技"]);

  const sections = normalizeReportSections({
    products: "产品 A",
    risks: [{ summary: "风险 A", sourceClaimIds: "c1", kind: "invalid" }]
  });
  assert.equal(sections.products[0].kind, "fact");
  assert.deepEqual(sections.risks[0], { text: "风险 A", claimIds: ["c1"], kind: "fact" });
  assert.match(buildMeetingSumReportId({
    request,
    identity,
    document: { sha256: "hash" }
  }), /^meeting_sum_report_/);
});

test("meeting-sum document extraction covers dependency, failure and fallback-page boundaries", async () => {
  assert.throws(
    () => createMeetingSumDocumentSourceService(),
    /extractFile is required/
  );
  const failed = createMeetingSumDocumentSourceService({
    documentExtractionService: { extractFile: async () => ({ ok: false }) }
  });
  assert.equal((await failed.extract({ filename: "x.pdf" })).error, "会议 PDF 解析失败");

  const service = createMeetingSumDocumentSourceService({
    documentExtractionService: {
      extractFile: async () => ({
        ok: true,
        text: "正文".repeat(120),
        pages: [{ page: 0, markdown: "内容" }],
        stagedPath: "/tmp/staged.pdf"
      })
    },
    now: () => NOW
  });
  const result = await service.extract({ filename: "x.pdf", stagedPath: "/tmp/input.pdf" });
  assert.equal(result.ok, true);
  assert.equal(result.document.mime, "application/pdf");
  assert.equal(result.document.pages[0].page, 1);
  assert.equal(result.document.pageCount, 1);
  assert.equal(result.document.stagedPath, "/tmp/staged.pdf");
  assert.deepEqual(normalizePages([], "普通正文"), [{ page: 1, text: "普通正文" }]);
});

test("meeting-sum model batches each page once and fails closed on model errors", async () => {
  assert.deepEqual(batchPages([
    { page: 1, rawText: "abc" },
    { page: 2, markdown: "def" },
    { page: 3, text: "" }
  ], 4).map((batch) => batch.map((page) => page.page)), [[1], [2]]);
  assert.throws(() => createMeetingSumModelService(), /generateJson is required/);

  const failures = [
    Result.fail("pdf failed"),
    Result.fail("research failed"),
    Result.fail("synthesis failed")
  ];
  const service = createMeetingSumModelService({
    structuredJsonModelService: { generateJson: async () => failures.shift() },
    now: () => NOW
  });
  assert.equal((await service.analyzeDocument({
    document: { id: "pdf", pages: [] }
  })).error, "会议 PDF 没有可分析正文");
  assert.equal((await service.analyzeDocument({
    request: {},
    document: { id: "pdf", pages: [{ page: 1, text: "正文" }] }
  })).error, "pdf failed");
  assert.equal((await service.analyzeResearch({
    pages: [{ id: "s", text: "正文", bodyAvailable: true }]
  })).error, "research failed");
  assert.equal((await service.synthesizeReport()).error, "synthesis failed");

  const noBody = await service.analyzeResearch({
    pages: [{ id: "snippet", sourceType: "media", bodyAvailable: false }]
  });
  assert.equal(noBody.ok, true);
  assert.equal(noBody.analysis.claims.length, 0);
  assert.equal(noBody.analysis.sources[0].entityDecision, "unknown");

  const filtered = validateSynthesizedSections({
    products: [
      { text: "分析伪装成事实", claimIds: ["analysis"], kind: "fact" },
      { text: "可见分析", claimIds: ["analysis"], kind: "analysis" },
      { text: "未知事实", claimIds: ["missing"], kind: "fact" }
    ]
  }, [{ id: "analysis", claimType: "analysis" }]);
  assert.deepEqual(filtered.products.map((item) => item.text), ["可见分析"]);
});

test("meeting-sum quality gate reports every blocking projection and nonblocking research gap", () => {
  const gate = createMeetingSumQualityGateService();
  const report = {
    identity: {},
    sources: [{ id: "s1" }],
    claims: [
      {
        id: "analysis",
        domain: "financials",
        value: 100,
        claimType: "analysis",
        verificationStatus: "unverified",
        sourceRefs: ["missing"]
      },
      {
        id: "conflict",
        domain: "funding",
        currency: "USD",
        period: "2026",
        rawValue: "$10m",
        claimType: "reported",
        verificationStatus: "conflicted",
        sourceRefs: ["s1"]
      }
    ],
    sections: {
      products: [{ text: "无引用", claimIds: [], kind: "fact" }],
      financials: [{ text: "分析事实", claimIds: ["analysis"], kind: "fact" }],
      funding: [{ text: "冲突事实", claimIds: ["conflict"], kind: "fact" }]
    },
    coverage: [
      { domain: "technology", status: "search_failed", reason: "timeout" },
      { domain: "customers", status: "not_mentioned" },
      { domain: "strategy", status: "covered" }
    ],
    conflicts: [{ domain: "funding", severity: "high" }],
    verificationFindings: [{ code: "verified_note", domain: "funding", claimIds: ["conflict"] }]
  };
  const result = gate.inspect(report);
  const codes = result.findings.map((finding) => finding.code);
  assert.equal(result.passed, false);
  assert.ok(result.score >= 0);
  assert.ok(codes.includes("identity_missing"));
  assert.ok(codes.includes("report_item_without_claim"));
  assert.ok(codes.includes("analysis_projected_as_fact"));
  assert.ok(codes.includes("conflicted_claim_projected_as_fact"));
  assert.ok(codes.includes("claim_without_source"));
  assert.ok(codes.includes("metric_context_incomplete"));
  assert.ok(codes.includes("research_search_failed"));
  assert.ok(codes.includes("research_gap"));
  assert.ok(codes.includes("isolated_data_conflict"));
  assert.ok(codes.includes("verified_note"));
  assert.equal(gate.inspect({
    identity: { canonicalName: "星河", confidence: 0.9 },
    sources: [],
    claims: [],
    sections: {},
    coverage: []
  }).findings.some((finding) => finding.code === "report_empty"), true);
});

test("meeting-sum repair runner retains the best report across failed and regressive repairs", async () => {
  assert.throws(
    () => createMeetingSumQualityRepairRunner({}),
    /qualityGate.inspect is required/
  );
  let inspection = 0;
  let repair = 0;
  const runner = createMeetingSumQualityRepairRunner({
    qualityGate: {
      inspect: () => {
        inspection += 1;
        return inspection === 1
          ? { passed: false, score: 50, blockingFindings: [{ code: "report_empty" }] }
          : { passed: false, score: 40, blockingFindings: [{ code: "report_empty" }] };
      }
    },
    remediationService: {
      repair: async ({ report }) => {
        repair += 1;
        if (repair === 1) return Result.fail("temporary");
        return Result.ok({ report: { ...report, sections: { products: [{ text: "changed" }] } } });
      }
    },
    maxAttempts: 2
  });
  const initial = { identity: {}, sections: {}, claims: [], conflicts: [] };
  const result = await runner.run({}, initial);
  assert.equal(result.ok, true);
  assert.equal(result.quality.score, 50);
  assert.equal(result.attempts.length, 2);
  assert.equal(result.attempts[0].ok, false);
  assert.equal(result.exhausted, true);
  assert.equal(reportFingerprint(initial), reportFingerprint({ ...initial }));

  const noRepair = await createMeetingSumQualityRepairRunner({
    qualityGate: {
      inspect: () => ({ passed: false, score: 1, blockingFindings: [] })
    }
  }).run({}, initial);
  assert.equal(noRepair.attempts.length, 0);
});

test("meeting-sum pipeline steps preserve failed work and degraded research paths", async () => {
  const invalid = await new ValidateRequestStep({ now: () => NOW }).process({ input: {} });
  assert.equal(invalid.shouldStop, true);
  const valid = await new ValidateRequestStep({ now: () => NOW }).process({
    input: { filename: "x.pdf", dataBase64: "eA==" }
  });
  assert.equal(valid.request.filename, "x.pdf");

  assert.equal((await new ExtractDocumentStep({
    documentSourceService: { extract: async () => Result.fail("extract") }
  }).process({ request: {} })).shouldStop, true);
  assert.equal((await new ExtractDocumentStep({
    documentSourceService: { extract: async () => Result.ok({ document: { id: "pdf" } }) }
  }).process({ request: {} })).document.id, "pdf");

  assert.equal((await new AnalyzeDocumentStep({
    modelService: { analyzeDocument: async () => Result.fail("analysis") },
    materialDigestService: {
      extract: async () => Result.ok({ digest: { items: [], coverage: {}, extraction: {} } })
    }
  }).process({ request: {}, document: {} })).shouldStop, true);
  assert.equal((await new AnalyzeDocumentStep({
    modelService: { analyzeDocument: async () => Result.ok({ analysis: { identity: {} } }) },
    materialDigestService: {
      extract: async () => Result.ok({
        digest: {
          items: [],
          coverage: {},
          extraction: {}
        }
      })
    }
  }).process({ request: {}, document: {} })).documentAnalysis.identity.constructor, Object);
  const documentProgress = [];
  const failedDigest = await new AnalyzeDocumentStep({
    modelService: { analyzeDocument: async () => Result.ok({ analysis: { identity: {} } }) },
    materialDigestService: { extract: async () => Result.fail("digest") }
  }).process({
    request: {},
    document: {},
    onProgress: (event) => documentProgress.push(event)
  });
  assert.equal(failedDigest.shouldStop, true);
  assert.equal(failedDigest.result.error, "digest");
  assert.match(documentProgress[0].message, /逐页整理/);

  const noQueries = await new RunResearchStep({
    researchService: { research: async () => Result.ok() }
  }).process({ researchPlan: { queries: [], gaps: [{ domain: "funding", reason: "gap" }] } });
  assert.equal(noQueries.research.coverage[0].status, "search_failed");
  const failedResearch = await new RunResearchStep({
    researchService: { research: async () => Result.fail("offline") },
    logger: { warn: () => {} }
  }).process({
    researchPlan: {
      queries: [{ section: "funding", query: "A funding" }],
      gaps: []
    },
    documentAnalysis: { identity: {} }
  });
  assert.equal(failedResearch.research.failures[0].error, "offline");
  assert.equal(failedResearchCoverage({
    queries: [
      { section: "funding", query: "q1" },
      { section: "funding", query: "q2" }
    ]
  })[0].attemptedQueries.length, 2);

  const noPages = await new AnalyzeResearchStep({
    modelService: {}
  }).process({ research: { pages: [], sources: [{ id: "s" }] } });
  assert.deepEqual(noPages.researchAnalysis.claims, []);
  const failedAudit = await new AnalyzeResearchStep({
    modelService: { analyzeResearch: async () => Result.fail("audit") },
    logger: { warn: () => {} }
  }).process({
    documentAnalysis: { identity: {} },
    research: {
      pages: [{ id: "s" }],
      sources: [],
      coverage: [
        { domain: "funding", status: "covered" },
        { domain: "team", status: "not_found", reason: "none" }
      ]
    }
  });
  assert.equal(failedAudit.research.coverage[0].status, "search_failed");
  assert.equal(failedAudit.research.coverage[1].status, "not_found");

  const persistFailed = await new PersistReportStep({
    repository: { save: async () => ({ ok: false }) }
  }).process({ report: { id: "r" } });
  assert.equal(persistFailed.shouldStop, true);
  const persisted = await new PersistReportStep({
    repository: { save: async () => ({ ok: true }) }
  }).process({ report: { id: "r", status: "published" } });
  assert.equal(persisted.report.version, 1);
});
