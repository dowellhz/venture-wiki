"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  normalizeExtractedRelations
} = require("../content-relation/relation-extraction-normalizer.js");
const {
  createRelationExtractionService,
  EXTRACTOR_VERSION
} = require("../content-relation/relation-extraction-service.js");

test("relation extraction normalizer only keeps registered predicates with exact quotes", () => {
  const relations = normalizeExtractedRelations({
    relations: [{
      predicate: "report_mentions_company",
      objectLabel: "星河科技",
      section: "市场格局",
      quote: "星河科技发布了新一代平台",
      confidence: 0.9
    }, {
      predicate: "company_competes_with_company",
      objectLabel: "竞争公司",
      section: "市场格局",
      quote: "竞争公司",
      confidence: 0.9
    }, {
      predicate: "report_mentions_technology",
      objectLabel: "世界模型",
      section: "市场格局",
      quote: "原文不存在",
      confidence: 0.9
    }]
  }, {
    sections: { 市场格局: "报告显示，星河科技发布了新一代平台。" }
  });

  assert.equal(relations.length, 1);
  assert.equal(relations[0].predicate, "report_mentions_company");
});

test("relation extraction creates review candidates for exact companies and concepts", async () => {
  const saved = [];
  const runs = [];
  const service = createRelationExtractionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => ({
        id: "report_1",
        type: "行业",
        title: "机器人行业报告",
        renderMode: "markdown",
        updatedAt: "2026-07-16T08:00:00.000Z",
        sections: { 市场格局: "星河科技采用世界模型开发机器人。" }
      }),
      readEntriesByNames: async () => [{
        id: "company_1",
        type: "公司",
        title: "星河科技",
        aliases: []
      }]
    },
    repository: {
      retractStaleProjectionAssertions: async () => Result.ok({ retracted: 0 }),
      saveCandidates: async (candidates) => {
        saved.push(...candidates);
        return Result.ok({ saved: candidates.length, candidateIds: candidates.map((item) => item.id) });
      },
      recordProjectionRun: async (run) => {
        runs.push(run);
        return Result.ok();
      }
    },
    aiService: {
      isEnabled: () => true,
      extractRelations: async () => Result.ok({
        model: "test-model",
        relations: [{
          predicate: "report_mentions_company",
          objectLabel: "星河科技",
          section: "市场格局",
          quote: "星河科技采用世界模型开发机器人",
          confidence: 0.94,
          reason: "报告直接提及"
        }, {
          predicate: "report_mentions_technology",
          objectLabel: "世界模型",
          section: "市场格局",
          quote: "星河科技采用世界模型开发机器人",
          confidence: 0.88,
          reason: "报告直接提及"
        }]
      })
    },
    now: () => "2026-07-16T09:00:00.000Z"
  });

  const result = await service.extractEntry("report_1");

  assert.equal(result.ok, true);
  assert.equal(result.candidates, 2);
  assert.equal(saved[0].status, "pending");
  assert.equal(saved[0].proposedAssertion.assertion.trustTier, "extracted");
  assert.equal(saved[0].data.ownerUpdatedAt, "2026-07-16T08:00:00.000Z");
  assert.equal(runs[0].projectorKey, "ai_relation_extraction_v1");
  assert.equal(runs[0].data.extractorVersion, EXTRACTOR_VERSION);
  assert.equal(service.extractorVersion, EXTRACTOR_VERSION);
});

test("relation extraction resolves exact people and canonical funding events", async () => {
  let candidates = [];
  const service = createRelationExtractionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => ({
        id: "report_people_funding",
        type: "行业",
        title: "融资事件分析",
        renderMode: "markdown",
        updatedAt: "2026-07-31T00:00:00.000Z",
        sections: {
          正文: "李明解释了星河科技 A 轮融资的产业意义。"
        }
      }),
      readEntriesByNames: async () => [{
        id: "person_li_ming",
        type: "人物",
        title: "李明",
        aliases: []
      }]
    },
    repository: {
      readCanonicalNodesByLabels: async () => [{
        displayType: "funding_event",
        canonicalRefType: "us_funding_event",
        canonicalRefId: "funding_event_1",
        label: "星河科技 A 轮融资",
        normalizedKey: "星河科技 a 轮融资"
      }],
      retractStaleProjectionAssertions: async () => Result.ok(),
      saveCandidates: async (items) => {
        candidates = items;
        return Result.ok({ saved: items.length, candidateIds: items.map((item) => item.id) });
      },
      recordProjectionRun: async () => Result.ok()
    },
    aiService: {
      isEnabled: () => true,
      extractRelations: async () => Result.ok({ relations: [{
        predicate: "report_mentions_person",
        objectLabel: "李明",
        section: "正文",
        quote: "李明解释了星河科技 A 轮融资",
        confidence: 0.94
      }, {
        predicate: "report_analyzes_funding_event",
        objectLabel: "星河科技 A 轮融资",
        section: "正文",
        quote: "星河科技 A 轮融资的产业意义",
        confidence: 0.93
      }] })
    }
  });

  const result = await service.extractEntry("report_people_funding");

  assert.equal(result.ok, true);
  assert.deepEqual(
    candidates.map((item) => item.proposedAssertion.nodes[1].displayType),
    ["person", "funding_event"]
  );
  assert.equal(
    candidates[1].proposedAssertion.nodes[1].canonicalRefId,
    "funding_event_1"
  );
});

test("relation extraction preserves accepted relations when AI extraction fails", async () => {
  let retracted = 0;
  const service = createRelationExtractionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => ({
        id: "report_1",
        type: "行业",
        title: "机器人报告",
        renderMode: "markdown",
        updatedAt: "2026-07-31T00:00:00.000Z",
        sections: { 正文: "可验证正文" }
      })
    },
    repository: {
      retractStaleProjectionAssertions: async () => {
        retracted += 1;
        return Result.ok();
      }
    },
    aiService: {
      isEnabled: () => true,
      extractRelations: async () => Result.fail("model unavailable")
    }
  });

  const result = await service.extractEntry("report_1");

  assert.equal(result.ok, false);
  assert.equal(retracted, 0);
});

test("relation extraction keeps ambiguous companies unresolved instead of auto-linking", async () => {
  let candidates = null;
  const service = createRelationExtractionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => ({
        id: "report_1",
        type: "行业",
        title: "报告",
        renderMode: "markdown",
        updatedAt: "2026-07-16T08:00:00.000Z",
        sections: { 正文: "Alpha 宣布新产品。" }
      }),
      readEntriesByNames: async () => [
        { id: "company_1", type: "公司", title: "Alpha" },
        { id: "company_2", type: "公司", title: "Alpha" }
      ]
    },
    repository: {
      retractStaleProjectionAssertions: async () => Result.ok({ retracted: 0 }),
      saveCandidates: async (items) => {
        candidates = items;
        return Result.ok({ saved: items.length, candidateIds: [] });
      },
      recordProjectionRun: async () => Result.ok()
    },
    aiService: {
      isEnabled: () => true,
      extractRelations: async () => Result.ok({
        relations: [{
          predicate: "report_mentions_company",
          objectLabel: "Alpha",
          section: "正文",
          quote: "Alpha 宣布新产品",
          confidence: 0.8
        }]
      })
    }
  });

  await service.extractEntry("report_1");

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].proposedAssertion, null);
  assert.equal(candidates[0].resolutionCandidates.length, 2);
  assert.equal(candidates[0].data.unresolved, true);
});

test("relation extraction creates review candidates for company products technologies competitors and customers", async () => {
  let candidates = [];
  let receivedMaterial = null;
  const service = createRelationExtractionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => ({
        id: "company_subject",
        type: "公司",
        title: "星河智能",
        updatedAt: "2026-07-17T00:00:00.000Z",
        sections: {
          产品与服务: "公司提供星云平台，并采用世界模型技术。",
          市场与客户: "主要竞品为远航科技，已服务客户海岳集团，面向汽车制造商。"
        },
        companyIntroData: { products: { content: "星云平台" } }
      }),
      readEntriesByNames: async (names) => names.map((name, index) => ({
        id: `company_object_${index + 1}`,
        type: "公司",
        title: name
      }))
    },
    repository: {
      retractStaleProjectionAssertions: async () => Result.ok({ retracted: 0 }),
      saveCandidates: async (items) => {
        candidates = items;
        return Result.ok({ saved: items.length, candidateIds: items.map((item) => item.id) });
      },
      recordProjectionRun: async () => Result.ok()
    },
    aiService: {
      isEnabled: () => true,
      extractRelations: async (material) => {
        receivedMaterial = material;
        return Result.ok({ relations: [
          { predicate: "company_offers_product", objectLabel: "星云平台", section: "产品与服务", quote: "提供星云平台", confidence: 0.9 },
          { predicate: "company_uses_technology", objectLabel: "世界模型", section: "产品与服务", quote: "采用世界模型技术", confidence: 0.88 },
          { predicate: "company_competes_with_company", objectLabel: "远航科技", section: "市场与客户", quote: "竞品为远航科技", confidence: 0.92 },
          { predicate: "company_has_customer", objectLabel: "海岳集团", section: "市场与客户", quote: "服务客户海岳集团", confidence: 0.91 },
          { predicate: "company_targets_customer_segment", objectLabel: "汽车制造商", section: "市场与客户", quote: "面向汽车制造商", confidence: 0.86 }
        ] });
      }
    }
  });

  const result = await service.extractEntry("company_subject");

  assert.equal(result.ok, true);
  assert.equal(result.candidates, 5);
  assert.equal(receivedMaterial.displayType, "company");
  assert.match(receivedMaterial.sections["公司结构化信息"], /星云平台/);
  assert.deepEqual(candidates.map((item) => item.predicate), [
    "company_offers_product",
    "company_uses_technology",
    "company_competes_with_company",
    "company_has_customer",
    "company_targets_customer_segment"
  ]);
  assert.equal(candidates[0].proposedAssertion.nodes[0].displayType, "company");
  assert.equal(candidates[0].proposedAssertion.nodes[1].displayType, "product");
  assert.equal(candidates[2].proposedAssertion.nodes[1].canonicalRefType, "wiki_entry");
  assert.equal(candidates[4].proposedAssertion.nodes[1].displayType, "customer_segment");
});
