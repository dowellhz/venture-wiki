const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPersonDuplicateJudgeWorkerService,
  shouldAutoApplyDecision,
  shouldQueueForReview
} = require("../person/services/person-duplicate-judge-worker-service.js");

test("person duplicate judge worker auto-applies high-confidence merges", async () => {
  const store = createFakeStore([
    buildPerson("person_a", "都大龙", "创始人兼CEO", "章鱼动力"),
    buildPerson("person_b", "都大龙", "联合创始人、CTO", "鉴智机器人")
  ]);
  const merges = [];
  const service = createPersonDuplicateJudgeWorkerService({
    postgresWikiStore: store,
    judgeService: {
      judgeDuplicatePair: async () => ({
        samePerson: true,
        confidence: 0.96,
        recommendedAction: "merge",
        survivorId: "person_a",
        reason: "职业轨迹连续"
      })
    },
    mergeService: {
      mergeDuplicatePair: async (payload) => {
        merges.push(payload);
        return {
          ok: true,
          survivor: { id: "person_a" },
          duplicate: { id: "person_b" },
          mergedCompanyCount: 2,
          changedCompanyIds: ["company_a", "company_b"]
        };
      }
    },
    appendAuditEvent: async () => {}
  });

  const payload = await service.runOnce("manual", {
    enabled: true,
    intervalMs: 1000,
    maxPairs: 10,
    storeResultLimit: 20,
    autoApplyEnabled: true,
    autoApplyThreshold: 0.9
  });

  assert.equal(merges.length, 1);
  assert.equal(payload.summary.autoMerged, 1);
  assert.equal(payload.autoMerged.length, 1);
  assert.equal(payload.reviewQueue.length, 0);
  assert.equal(store.appState.personDuplicateJudgeWorker.summary.autoMerged, 1);
});

test("person duplicate judge worker queues low-confidence merges and reviews", async () => {
  const store = createFakeStore([
    buildPerson("person_a", "都大龙", "创始人兼CEO", "章鱼动力"),
    buildPerson("person_b", "都大龙", "联合创始人、CTO", "鉴智机器人"),
    buildPerson("person_c", "张伟", "CEO", "蓝海智能"),
    buildPerson("person_d", "张伟", "顾问", "无关公司")
  ]);
  const decisions = [
    {
      samePerson: true,
      confidence: 0.88,
      recommendedAction: "merge",
      survivorId: "person_a",
      reason: "较高但未到自动阈值"
    },
    {
      samePerson: true,
      confidence: 0.72,
      recommendedAction: "review",
      survivorId: "",
      reason: "需要人工判断"
    }
  ];
  let index = 0;
  const service = createPersonDuplicateJudgeWorkerService({
    postgresWikiStore: store,
    judgeService: {
      judgeDuplicatePair: async () => decisions[index++]
    },
    mergeService: {
      mergeDuplicatePair: async () => {
        throw new Error("should not auto merge below threshold");
      }
    },
    appendAuditEvent: async () => {}
  });

  const payload = await service.runOnce("manual", {
    enabled: true,
    intervalMs: 1000,
    maxPairs: 10,
    storeResultLimit: 20,
    autoApplyEnabled: true,
    autoApplyThreshold: 0.9
  });

  assert.equal(payload.summary.autoMerged, 0);
  assert.equal(payload.summary.queuedForReview, 2);
  assert.equal(payload.reviewQueue.length, 2);
  assert.match(payload.reviewQueue[0].reviewReason, /below auto-apply threshold/);
});

test("person duplicate judge worker decision helpers respect threshold", () => {
  assert.equal(shouldAutoApplyDecision({ samePerson: true, recommendedAction: "merge", confidence: 0.91 }, { autoApplyEnabled: true, autoApplyThreshold: 0.9 }), true);
  assert.equal(shouldAutoApplyDecision({ samePerson: true, recommendedAction: "merge", confidence: 0.89 }, { autoApplyEnabled: true, autoApplyThreshold: 0.9 }), false);
  assert.equal(shouldQueueForReview({ samePerson: true, recommendedAction: "merge", confidence: 0.89 }, { autoApplyThreshold: 0.9 }), true);
  assert.equal(shouldQueueForReview({ samePerson: true, recommendedAction: "review", confidence: 0.7 }, { autoApplyThreshold: 0.9 }), true);
  assert.equal(shouldQueueForReview({ samePerson: false, recommendedAction: "review", confidence: 0.5 }, { autoApplyThreshold: 0.9 }), true);
});

test("person duplicate judge worker skips pairs manually kept separate", async () => {
  const store = createFakeStore([
    buildPerson("person_a", "都大龙", "创始人兼CEO", "章鱼动力"),
    buildPerson("person_b", "都大龙", "联合创始人、CTO", "鉴智机器人")
  ]);
  store.appState.personDuplicateJudgeWorker = {
    resolvedReviews: [{
      action: "keep_separate",
      leftId: "person_a",
      rightId: "person_b"
    }]
  };
  let judgeCalls = 0;
  const service = createPersonDuplicateJudgeWorkerService({
    postgresWikiStore: store,
    judgeService: {
      judgeDuplicatePair: async () => {
        judgeCalls += 1;
        return {
          samePerson: true,
          confidence: 0.95,
          recommendedAction: "merge",
          survivorId: "person_a"
        };
      }
    },
    appendAuditEvent: async () => {}
  });

  const payload = await service.runOnce("manual", {
    enabled: true,
    intervalMs: 1000,
    maxPairs: 10,
    storeResultLimit: 20,
    autoApplyEnabled: true,
    autoApplyThreshold: 0.9
  });

  assert.equal(judgeCalls, 0);
  assert.equal(payload.candidatePairs, 0);
  assert.equal(payload.reviewQueue.length, 0);
});

test("person duplicate judge worker marks legacy pair usage as unknown", async () => {
  const store = createFakeStore([
    buildPerson("person_a", "都大龙", "CEO", "甲公司"),
    buildPerson("person_b", "都大龙", "CTO", "乙公司")
  ]);
  store.appState.personDuplicateJudgeWorker = {
    lastRunAt: "2026-01-01T00:00:00.000Z",
    results: [{ pairKey: "person_a::person_b", decision: { recommendedAction: "review" } }]
  };
  let receivedContext;
  const service = createPersonDuplicateJudgeWorkerService({
    postgresWikiStore: store,
    judgeService: {
      judgeDuplicatePair: async (_pair, context) => {
        receivedContext = context;
        return { samePerson: false, confidence: 0.8, recommendedAction: "keep_separate" };
      }
    }
  });
  await service.runOnce("interval", {
    enabled: true, intervalMs: 1000, maxPairs: 10, storeResultLimit: 20,
    autoApplyEnabled: false, autoApplyThreshold: 0.9
  });
  assert.equal(receivedContext.historicalUsageUnknown, true);
});

function buildPerson(id, title, role, companyName) {
  return {
    id,
    type: "人物",
    title,
    updatedAt: "2026-01-01T00:00:00.000Z",
    summary: `${title}现任${companyName} ${role}。`,
    personProfile: {
      currentTitle: role,
      currentCompanies: [companyName],
      companyRelations: [{ companyName, role, relationType: "current_role" }],
      profileText: `${title}现任${companyName} ${role}。`
    },
    sections: { 人物简介: `${title}现任${companyName} ${role}。` },
    personFacts: []
  };
}

function createFakeStore(entries) {
  const state = { entries: JSON.parse(JSON.stringify(entries)) };
  return {
    appState: {},
    async readClientState() {
      return JSON.parse(JSON.stringify(state));
    },
    async readAppStateValue(key, fallback = {}) {
      return this.appState[key] ?? fallback;
    },
    async writeAppStateValue(key, value) {
      this.appState[key] = JSON.parse(JSON.stringify(value));
      return { ok: true };
    }
  };
}
