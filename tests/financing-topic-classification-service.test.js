"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { Result } = require("../shared/result.js");
const {
  createFinancingTopicAssessmentService
} = require("../financing-classification/financing-topic-assessment-service.js");
const {
  createFinancingReportManifestService
} = require("../financing-classification/financing-report-manifest-service.js");
const {
  createFinancingTopicPolicyRegistry
} = require("../financing-classification/financing-topic-policy-registry.js");

test("financing topic policy projects authoritative AI and healthcare dimensions", () => {
  const registry = createFinancingTopicPolicyRegistry();
  const ai = registry.resolveAuthoritative(eventWithCategory("ai_event", "AI 与智能化", "AI Agent", 0.93), "ai");
  const healthcare = registry.resolveAuthoritative(eventWithCategory("medical_event", "医疗健康", "医疗器械", 0.95), "healthcare");
  const nonHealthcare = registry.resolveAuthoritative(eventWithCategory("saas_event", "企业服务", "SaaS", 0.96), "healthcare");

  assert.equal(ai.decision, "included");
  assert.equal(ai.layer, "agent");
  assert.equal(healthcare.decision, "included");
  assert.equal(healthcare.subSector, "医疗健康 / 医疗器械");
  assert.equal(nonHealthcare.decision, "excluded");
});

test("financing topic assessment reuses the same evidence revision without another model call", async () => {
  const rows = [];
  let modelCalls = 0;
  const repository = {
    readCurrentAssessments: async ({ eventIds, topics }) => rows.filter((item) => eventIds.includes(item.eventId) && topics.includes(item.topic)),
    upsertAssessments: async (items) => rows.push(...items)
  };
  const service = createFinancingTopicAssessmentService({
    assessmentRepository: repository,
    structuredJsonModelService: {
      generateJson: async () => {
        modelCalls += 1;
        return Result.ok({
          value: {
            classifications: [{
              eventId: "agent_event",
              topic: "ai",
              decision: "included",
              confidence: 0.94,
              primaryVertical: "AI 与智能化",
              layer: "agent",
              reason: "主营向客户交付 AI Agent",
              evidence: ["企业级智能体平台"]
            }]
          }
        });
      }
    },
    now: () => "2026-08-02T00:00:00.000Z"
  });
  const event = {
    id: "agent_event",
    companyName: "Agent Works",
    topicEvidence: { business: "向企业客户交付智能体平台" }
  };

  const first = await service.assessEvents({ events: [event], topics: ["ai"] });
  const second = await service.assessEvents({ events: [event], topics: ["ai"] });

  assert.equal(first.selectedByTopic.ai.length, 1);
  assert.equal(second.selectedByTopic.ai.length, 1);
  assert.equal(second.assessments[0].reused, true);
  assert.equal(modelCalls, 1);
});

test("medical narrative candidates reach structured classification instead of keyword final decisions", async () => {
  const prompts = [];
  const service = createFinancingTopicAssessmentService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        prompts.push(request.prompt);
        return Result.ok({
          value: {
            classifications: [{
              eventId: "clinical_tools",
              topic: "healthcare",
              decision: "included",
              confidence: 0.93,
              primaryVertical: "医疗健康",
              subSector: "临床工具",
              reason: "核心产品直接用于临床诊断",
              evidence: ["向医院交付临床诊断设备"]
            }]
          }
        });
      }
    }
  });

  const result = await service.assessEvents({
    events: [{
      id: "clinical_tools",
      companyName: "Clinical Tools",
      topicEvidence: { business: "向医院交付临床诊断设备" }
    }],
    topics: ["healthcare"]
  });

  assert.equal(result.selectedByTopic.healthcare.length, 1);
  assert.equal(result.annotatedEvents[0].topicClassification.subSector, "医疗健康 / 临床工具");
  assert.match(prompts[0], /不是关键词识别/);
});

test("classifier outages retain uncertain assessments and non-blocking warnings", async () => {
  const persisted = [];
  const service = createFinancingTopicAssessmentService({
    assessmentRepository: {
      readCurrentAssessments: async () => [],
      upsertAssessments: async (items) => persisted.push(...items)
    }
  });

  const result = await service.assessEvents({
    events: [{ id: "unknown", companyName: "Unknown", topicEvidence: { business: "证据不足" } }],
    topics: ["healthcare"]
  });

  assert.equal(result.ok, true);
  assert.equal(result.selectedByTopic.healthcare.length, 0);
  assert.equal(result.assessments[0].decision, "uncertain");
  assert.equal(result.assessments[0].requiresManualReview, false);
  assert.match(result.warnings[0], /模型未配置/);
  assert.equal(persisted.length, 1);
});

test("uncertain snapshots are retried automatically on the next report run", async () => {
  const rows = [];
  let available = false;
  let calls = 0;
  const service = createFinancingTopicAssessmentService({
    assessmentRepository: {
      readCurrentAssessments: async () => rows,
      upsertAssessments: async (items) => {
        rows.splice(0, rows.length, ...items);
      }
    },
    classifierService: {
      classify: async () => {
        calls += 1;
        return available
          ? Result.ok({
              classifications: [{
                eventId: "retry_event",
                topic: "ai",
                decision: "included",
                confidence: 0.93,
                layer: "application",
                method: "structured_ai",
                reason: "已补齐主营证据",
                evidence: ["AI 原生应用"]
              }]
            })
          : Result.fail("temporary outage");
      }
    }
  });
  const event = { id: "retry_event", companyName: "Retry AI", topicEvidence: { business: "待核验" } };

  const first = await service.assessEvents({ events: [event], topics: ["ai"] });
  available = true;
  const second = await service.assessEvents({ events: [event], topics: ["ai"] });

  assert.equal(first.assessments[0].decision, "uncertain");
  assert.equal(second.assessments[0].decision, "included");
  assert.equal(calls, 2);
});

test("large classification runs are isolated into bounded model batches", async () => {
  const batchSizes = [];
  const service = createFinancingTopicAssessmentService({
    classifierService: {
      classify: async (events, topics) => {
        batchSizes.push(events.length);
        return Result.ok({
          classifications: events.map((event) => ({
            eventId: event.id,
            topic: topics[0],
            decision: "excluded",
            confidence: 0.95,
            method: "structured_ai",
            reason: "明确非目标主营",
            evidence: ["主营证据"]
          }))
        });
      }
    }
  });
  const events = Array.from({ length: 81 }, (_, index) => ({
    id: `batch_${index}`,
    companyName: `Company ${index}`,
    topicEvidence: { business: `Business ${index}` }
  }));

  const result = await service.assessEvents({ events, topics: ["ai"] });

  assert.equal(result.assessments.length, 81);
  assert.deepEqual(batchSizes, [40, 40, 1]);
});

test("report manifest freezes selected event ids and classification revisions", async () => {
  const stored = [];
  const assessmentService = createFinancingTopicAssessmentService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({
        value: {
          classifications: [{
            eventId: "medical_1",
            topic: "healthcare",
            decision: "included",
            confidence: 0.96,
            subSector: "创新药",
            reason: "主营为创新药研发",
            evidence: ["临床阶段候选药物"]
          }]
        }
      })
    }
  });
  const service = createFinancingReportManifestService({
    assessmentService,
    manifestRepository: { upsertReportManifest: async (manifest) => stored.push(manifest) },
    now: () => "2026-08-02T00:00:00.000Z"
  });

  const result = await service.buildReportManifest({
    events: [{ id: "medical_1", companyName: "Drug Co", topicEvidence: { business: "临床阶段候选药物" } }],
    topic: "healthcare",
    reportKind: "monthly",
    from: "2026-07-01",
    to: "2026-07-31"
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.manifest.eventIds, ["medical_1"]);
  assert.equal(result.manifest.assessments[0].sourceRevision.length, 64);
  assert.equal(result.events[0].topicClassification.topic, "healthcare");
  assert.equal(stored[0].revision, result.manifest.revision);
});

function eventWithCategory(id, level1, level2, confidence) {
  return {
    id,
    companyName: id,
    topicEvidence: {
      directoryClassification: {
        method: "ai",
        categories: [{ level1, level2, confidence, reason: "权威主营分类" }]
      }
    }
  };
}
