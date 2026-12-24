"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createDurablePipelineStore } = require("./helpers/durable-pipeline-store.js");
const {
  createPersonDuplicateJudgePipelineService
} = require("../person/services/person-duplicate-judge-pipeline-service.js");
const { createPersonDuplicateAiJudgeService } = require("../person/services/person-duplicate-ai-judge-service.js");

test("person duplicate judge persists its model budget and reuses a confirmed decision", async () => {
  const store = createDurablePipelineStore();
  const config = { provider: "test", model: "judge-v1", baseUrl: "https://model.test", apiKey: "secret-1" };
  let modelCalls = 0;
  const service = createPersonDuplicateJudgePipelineService({
    checkpointStore: store,
    getModelConfig: () => config,
    createLeaseId: sequence("lease"),
    judgeService: {
      judgeDuplicatePair: async (_pair, context) => {
        const reserved = await context.modelCallBudget.reserve({
          operation: "person_duplicate_judge", model: config.model,
          requestRevision: "request-v1", maxTokens: 1000,
          operationBudget: context.modelCallOperationBudgets.person_duplicate_judge
        });
        assert.equal(reserved.ok, true);
        modelCalls += 1;
        assert.equal((await context.modelCallBudget.settle({
          reservationId: reserved.reservationId, status: "succeeded", actualTokens: 42
        })).ok, true);
        return decision();
      }
    }
  });
  const pair = buildPair();
  assert.equal((await service.judgeDuplicatePair(pair)).recommendedAction, "merge");
  config.apiKey = "secret-2";
  assert.equal((await service.judgeDuplicatePair(pair)).recommendedAction, "merge");
  assert.equal(modelCalls, 1, "credential rotation must reuse the confirmed decision");
  const [row] = [...store.records.values()];
  assert.equal(row.data.partialByStage.judge.modelBudget.calls.length, 1);
  assert.equal(row.data.partialByStage.judge.modelBudget.calls[0].status, "succeeded");
});

test("person duplicate durable pipeline composes the real AI judge and result checkpoint", async () => {
  const store = createDurablePipelineStore();
  const config = { provider: "test", model: "judge-v1", baseUrl: "https://model.test", apiKey: "secret" };
  let fetches = 0;
  const judgeService = createPersonDuplicateAiJudgeService({
    getModelConfig: () => config,
    fetchImpl: async () => {
      fetches += 1;
      return { ok: true, json: async () => ({
        choices: [{ message: { content: JSON.stringify({ samePerson: false, confidence: 0.97,
          recommendedAction: "keep_separate", survivorId: "", reason: "conflicting roles",
          supportingSignals: [], conflictSignals: ["role"] }) } }], usage: { total_tokens: 33 }
      }) };
    }
  });
  const service = createPersonDuplicateJudgePipelineService({
    checkpointStore: store, judgeService, getModelConfig: () => config, createLeaseId: sequence("real")
  });
  assert.equal((await service.judgeDuplicatePair(buildPair())).recommendedAction, "keep_separate");
  assert.equal((await service.judgeDuplicatePair(buildPair())).recommendedAction, "keep_separate");
  assert.equal(fetches, 1);
  const [row] = [...store.records.values()];
  assert.equal(row.data.partialByStage.judge.modelBudget.calls[0].status, "succeeded");
  assert.equal(row.data.partialByStage.judge.modelCheckpointData.personDuplicateJudgeModel.stage, "response");
});

test("person duplicate judge preserves uncertain calls and exhausts a bounded retry", async () => {
  const store = createDurablePipelineStore();
  let transports = 0;
  const service = createPersonDuplicateJudgePipelineService({
    checkpointStore: store,
    getModelConfig: () => ({ provider: "test", model: "judge-v1", baseUrl: "https://model.test" }),
    createLeaseId: sequence("retry"),
    judgeService: {
      judgeDuplicatePair: async (_pair, context) => {
        const reserved = await context.modelCallBudget.reserve({
          operation: "person_duplicate_judge", model: "judge-v1",
          requestRevision: `request-${transports + 1}`, maxTokens: 1000,
          operationBudget: context.modelCallOperationBudgets.person_duplicate_judge
        });
        if (!reserved.ok) throw Object.assign(new Error(reserved.error), { code: reserved.code, retryable: false });
        transports += 1;
        await context.modelCallBudget.settle({ reservationId: reserved.reservationId, status: "uncertain" });
        throw new Error("connection lost");
      }
    }
  });
  await assert.rejects(service.judgeDuplicatePair(buildPair()), /connection lost/);
  await assert.rejects(service.judgeDuplicatePair(buildPair()), /connection lost/);
  await assert.rejects(service.judgeDuplicatePair(buildPair()), (error) => error.code === "retry_budget_exhausted");
  assert.equal(transports, 2);
});

test("person duplicate judge invalidates an unavailable result when credentials become configured", async () => {
  const store = createDurablePipelineStore();
  const config = { provider: "test", model: "judge-v1", baseUrl: "https://model.test", apiKey: "" };
  let calls = 0;
  const service = createPersonDuplicateJudgePipelineService({
    checkpointStore: store,
    getModelConfig: () => config,
    createLeaseId: sequence("credential"),
    judgeService: {
      judgeDuplicatePair: async () => {
        calls += 1;
        return { samePerson: false, confidence: 0, recommendedAction: "review", reason: config.apiKey ? "model" : "unavailable" };
      }
    }
  });
  assert.equal((await service.judgeDuplicatePair(buildPair())).reason, "unavailable");
  config.apiKey = "secret-1";
  assert.equal((await service.judgeDuplicatePair(buildPair())).reason, "model");
  config.apiKey = "secret-2";
  assert.equal((await service.judgeDuplicatePair(buildPair())).reason, "model");
  assert.equal(calls, 2);
});

test("person duplicate judge gives unknown historical work only one bounded recovery call", async () => {
  const store = createDurablePipelineStore();
  let transports = 0;
  const service = createPersonDuplicateJudgePipelineService({
    checkpointStore: store,
    getModelConfig: () => ({ provider: "test", model: "judge-v1" }),
    createLeaseId: sequence("history"),
    judgeService: {
      judgeDuplicatePair: async (_pair, context) => {
        const reserved = await context.modelCallBudget.reserve({
          operation: "person_duplicate_judge", model: "judge-v1", requestRevision: "history",
          maxTokens: 1000, operationBudget: context.modelCallOperationBudgets.person_duplicate_judge
        });
        if (!reserved.ok) throw Object.assign(new Error(reserved.error), { code: reserved.code, retryable: false });
        transports += 1;
        await context.modelCallBudget.settle({ reservationId: reserved.reservationId, status: "uncertain" });
        throw new Error("unknown delivery");
      }
    }
  });
  const options = { historicalUsageUnknown: true };
  await assert.rejects(service.judgeDuplicatePair(buildPair(), options), /unknown delivery/);
  await assert.rejects(service.judgeDuplicatePair(buildPair(), options),
    (error) => error.code === "MODEL_OPERATION_BUDGET_EXHAUSTED");
  assert.equal(transports, 1);
});

function buildPair() {
  return {
    left: { id: "person_a", title: "同名人物", personProfile: { currentCompanies: ["甲公司"] } },
    right: { id: "person_b", title: "同名人物", personProfile: { currentCompanies: ["乙公司"] } }
  };
}

function decision() {
  return { samePerson: true, confidence: 0.95, recommendedAction: "merge", survivorId: "person_a" };
}

function sequence(prefix) {
  let value = 0;
  return () => `${prefix}_${++value}`;
}
