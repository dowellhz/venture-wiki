"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const { createMeetingSumService } = require("../meeting-sum/meeting-sum-service.js");

function createFixture(overrides = {}) {
  const saved = [];
  const modelContexts = [];
  const documentSourceService = {
    extract: async () => Result.ok({
      document: {
        id: "pdf-source",
        filename: "星河科技会议纪要.pdf",
        sha256: "pdf-hash",
        engine: "mock",
        pageCount: 3,
        pages: [{ page: 1, text: "星河科技会议纪要正文".repeat(30) }],
        source: {
          id: "pdf-source",
          sourceType: "user_pdf",
          publisherIdentity: "target_company",
          independenceKey: "target_company",
          entityDecision: "accepted",
          bodyAvailable: true
        }
      }
    })
  };
  const modelService = {
    analyzeDocument: async (_input, context) => {
      modelContexts.push(context);
      return Result.ok({
      analysis: {
        identity: {
          canonicalName: "星河科技",
          legalName: "星河科技有限公司",
          confidence: 0.95,
          ambiguous: false
        },
        technologies: [{ key: "cpo", name: "硅光 CPO", claimIds: ["pdf-tech"] }],
        claims: [
          {
            id: "pdf-product",
            text: "公司提供硅光互连产品",
            domain: "products",
            subjectId: "星河科技",
            claimType: "reported",
            verificationStatus: "unverified",
            sourceRefs: ["pdf-source"],
            confidence: 0.9,
            page: 1
          },
          {
            id: "pdf-funding",
            text: "公司称 2025 年完成 1 亿元 A 轮融资",
            domain: "funding",
            metric: "funding_amount",
            value: 1,
            unit: "亿元",
            currency: "CNY",
            period: "2025",
            subjectId: "星河科技",
            claimType: "reported",
            verificationStatus: "unverified",
            sourceRefs: ["pdf-source"],
            confidence: 0.9,
            page: 2
          }
        ],
        coverage: [{ domain: "products", status: "covered" }]
      }
    }); },
    analyzeResearch: async (_input, context) => {
      modelContexts.push(context);
      return Result.ok({
      analysis: {
        sources: [{
          id: "investor-source",
          sourceType: "investor",
          title: "投资方公告",
          url: "https://investor.example/deal",
          independenceKey: "investor.example",
          entityDecision: "accepted",
          bodyAvailable: true
        }],
        claims: [{
          id: "web-funding",
          text: "投资方公告显示星河科技完成 1 亿元 A 轮融资",
          domain: "funding",
          metric: "funding_amount",
          value: 1,
          unit: "亿元",
          currency: "CNY",
          period: "2025",
          subjectId: "星河科技",
          claimType: "externally_supported",
          verificationStatus: "unverified",
          sourceRefs: ["investor-source"],
          confidence: 0.9
        }]
      }
    }); },
    synthesizeReport: async ({ claims }, context) => {
      modelContexts.push(context);
      return Result.ok({
      sections: {
        products: [{ text: "公司提供硅光互连产品", claimIds: ["pdf-product"], kind: "fact" }],
        funding: [{
          text: "2025 年完成 1 亿元 A 轮融资",
          claimIds: claims.filter((claim) => claim.metric === "funding_amount").map((claim) => claim.id),
          kind: "fact"
        }],
        marketCompetition: [{ text: "市场规模达到千亿元", claimIds: [], kind: "fact" }]
      }
    }); }
  };
  const researchService = {
    research: async () => Result.ok({
      pages: [{
        id: "investor-source",
        title: "投资方公告",
        url: "https://investor.example/deal",
        text: "投资方公告显示星河科技完成 1 亿元 A 轮融资。".repeat(10),
        bodyAvailable: true,
        entityDecision: "unknown",
        sourceType: "web"
      }],
      sources: [{
        id: "investor-source",
        title: "投资方公告",
        url: "https://investor.example/deal",
        bodyAvailable: true,
        entityDecision: "unknown",
        sourceType: "web"
      }],
      coverage: [{ domain: "funding", status: "covered", sourceRefs: ["investor-source"] }],
      attempts: [],
      failures: []
    })
  };
  const repository = {
    save: async (report) => {
      saved.push(report);
      return Result.ok({ reportId: report.id, version: 1 });
    }
  };
  const materialDigestService = {
    extract: async ({ document }) => Result.ok({
      digest: {
        items: [{
          id: "note-1",
          page: 1,
          topic: "会议内容",
          kind: "discussion",
          speaker: "",
          text: "讨论了硅光产品与融资计划。",
          sourceRef: document.id,
          fallback: false
        }],
        coverage: {
          expectedPages: [1],
          coveredPages: [1],
          missingPages: [],
          fallbackPages: [],
          ratio: 1
        },
        extraction: {
          attemptedBatches: 1,
          completedBatches: 1,
          auditedBatches: 1,
          failures: []
        }
      }
    })
  };
  return {
    modelContexts,
    saved,
    service: createMeetingSumService({
      documentSourceService,
      modelService,
      materialDigestService,
      researchService,
      repository,
      now: () => "2026-07-29T00:00:00.000Z",
      ...overrides
    })
  };
}

test("meeting-sum service generates, verifies, auto-publishes and persists a company report", async () => {
  const fixture = createFixture();
  const result = await fixture.service.generate({
    filename: "星河科技会议纪要.pdf",
    mime: "application/pdf",
    dataBase64: Buffer.from("pdf").toString("base64"),
    companyName: "星河科技"
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(fixture.saved.length, 2);
  assert.equal(fixture.saved[0].status, "processing");
  assert.equal(result.report.sections.marketCompetition.length, 0);
  assert.equal(
    result.report.claims.find((claim) => claim.id === "pdf-funding").verificationStatus,
    "cross_supported"
  );
  assert.doesNotMatch(JSON.stringify(result.report.sections), /千亿元/);
  assert.ok(fixture.modelContexts.length >= 3);
  assert.ok(fixture.modelContexts.every(context => context.jobId === "星河科技会议纪要.pdf"));
  assert.ok(fixture.modelContexts.every(context => context.modelResultCheckpointLimits.maxUnits === 64));
});

test("meeting-sum service retains PDF facts when internet research fails", async () => {
  const fixture = createFixture({
    researchService: {
      research: async () => Result.fail("search unavailable")
    }
  });
  const result = await fixture.service.generate({
    filename: "星河科技会议纪要.pdf",
    mime: "application/pdf",
    dataBase64: Buffer.from("pdf").toString("base64")
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.ok(result.report.coverage.some((item) => item.status === "search_failed"));
  assert.ok(result.report.sections.products.length);
  assert.doesNotMatch(result.report.sections.products[0].text, /材料称|未获外部核实/);
  assert.match(result.report.sectionNotes.products, /尚未获得独立核实/);
});

test("meeting-sum service retains a visible needs-review report for ambiguous entity", async () => {
  const fixture = createFixture({
    modelService: {
      analyzeDocument: async () => Result.ok({
        analysis: {
          identity: { canonicalName: "星河", confidence: 0.4, ambiguous: true },
          technologies: [],
          claims: [{
            id: "c1",
            text: "材料提到一家公司",
            domain: "companyBasic",
            sourceRefs: ["pdf-source"],
            claimType: "reported",
            verificationStatus: "unverified"
          }],
          coverage: []
        }
      }),
      analyzeResearch: async () => Result.ok({ analysis: { sources: [], claims: [] } }),
      synthesizeReport: async () => Result.ok({
        sections: { companyBasic: [{ text: "材料提到一家公司", claimIds: ["c1"], kind: "fact" }] }
      })
    }
  });
  const result = await fixture.service.generate({
    filename: "未知公司会议纪要.pdf",
    mime: "application/pdf",
    dataBase64: Buffer.from("pdf").toString("base64")
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "needs_review");
  assert.equal(fixture.saved.at(-1).status, "needs_review");
  assert.ok(result.report.quality.blockingFindings.some((item) => item.code === "identity_ambiguous"));
});

test("meeting-sum service validates injected ports and supports audit recorder objects", async () => {
  assert.throws(() => createMeetingSumService(), /documentSourceService.extract is required/);
  assert.throws(() => createMeetingSumService({
    documentSourceService: { extract() {} }
  }), /modelService.analyzeDocument is required/);
  assert.throws(() => createMeetingSumService({
    documentSourceService: { extract() {} },
    modelService: { analyzeDocument() {} }
  }), /modelService.analyzeResearch is required/);
  assert.throws(() => createMeetingSumService({
    documentSourceService: { extract() {} },
    modelService: { analyzeDocument() {}, analyzeResearch() {} }
  }), /modelService.synthesizeReport is required/);
  assert.throws(() => createMeetingSumService({
    documentSourceService: { extract() {} },
    modelService: { analyzeDocument() {}, analyzeResearch() {}, synthesizeReport() {} }
  }), /materialDigestService.extract is required/);
  assert.throws(() => createMeetingSumService({
    documentSourceService: { extract() {} },
    modelService: { analyzeDocument() {}, analyzeResearch() {}, synthesizeReport() {} },
    materialDigestService: { extract() {} }
  }), /researchService.research is required/);
  assert.throws(() => createMeetingSumService({
    documentSourceService: { extract() {} },
    modelService: { analyzeDocument() {}, analyzeResearch() {}, synthesizeReport() {} },
    materialDigestService: { extract() {} },
    researchService: { research() {} }
  }), /repository.save is required/);

  const auditEvents = [];
  const fixture = createFixture({
    auditService: {
      record: async (type, detail) => auditEvents.push({ type, detail })
    }
  });
  const result = await fixture.service.generate({
    filename: "星河科技会议纪要.pdf",
    dataBase64: Buffer.from("pdf").toString("base64"),
    requestedBy: "alice"
  });
  assert.equal(result.ok, true);
  assert.deepEqual(auditEvents.map((event) => event.type), [
    "meeting_sum.generate_started",
    "meeting_sum.generate_completed"
  ]);
});
