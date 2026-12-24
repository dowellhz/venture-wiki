const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPersonDuplicateAiJudgeService,
  buildDuplicateJudgeMessages,
  normalizeDuplicateDecision
} = require("../person/services/person-duplicate-ai-judge-service.js");

test("person duplicate judge prompt includes both person contexts", () => {
  const messages = buildDuplicateJudgeMessages({
    left: {
      id: "person_a",
      title: "都大龙",
      summary: "都大龙现任章鱼动力 创始人兼 CEO。",
      personProfile: { currentCompanies: ["章鱼动力"], currentTitle: "创始人兼 CEO" }
    },
    right: {
      id: "person_b",
      title: "都大龙",
      summary: "都大龙现任鉴智机器人 联合创始人、CTO。",
      personProfile: { currentCompanies: ["鉴智机器人"], currentTitle: "联合创始人、CTO" }
    }
  });

  assert.match(messages[0].content, /不能只因姓名相同/);
  assert.match(messages[1].content, /章鱼动力/);
  assert.match(messages[1].content, /鉴智机器人/);
});

test("person duplicate judge blocks auto merge under confidence threshold", () => {
  const decision = normalizeDuplicateDecision({
    samePerson: true,
    confidence: 0.7,
    recommendedAction: "merge",
    survivorId: "person_b",
    reason: "证据不足"
  }, { left: { id: "person_a" }, right: { id: "person_b" } });

  assert.equal(decision.samePerson, true);
  assert.equal(decision.recommendedAction, "review");
  assert.equal(decision.survivorId, "person_b");
});

test("person duplicate judge calls configured JSON model", async () => {
  const requests = [];
  const service = createPersonDuplicateAiJudgeService({
    getModelConfig: () => ({
      provider: "test",
      model: "test-model",
      baseUrl: "https://model.example/v1",
      apiKey: "key"
    }),
    appendAuditEvent: async () => {},
    fetchImpl: async (url, request) => {
      requests.push({ url, request });
      return {
        ok: true,
        async json() {
          return {
            choices: [{ message: { content: JSON.stringify({
              samePerson: true,
              confidence: 0.91,
              recommendedAction: "merge",
              survivorId: "person_b",
              reason: "同一职业轨迹",
              supportingSignals: ["姓名一致"],
              conflictSignals: []
            }) } }],
            usage: { total_tokens: 12 }
          };
        }
      };
    }
  });

  const decision = await service.judgeDuplicatePair({
    left: { id: "person_a", title: "都大龙" },
    right: { id: "person_b", title: "都大龙" }
  });

  assert.equal(decision.recommendedAction, "merge");
  assert.equal(requests[0].url, "https://model.example/v1/chat/completions");
  const body = JSON.parse(requests[0].request.body);
  assert.deepEqual(body.response_format, { type: "json_object" });
});

test("person duplicate judge forwards durable budget context before transport", async () => {
  const events = [];
  const service = createPersonDuplicateAiJudgeService({
    getModelConfig: () => ({ provider: "test", model: "judge-v1", baseUrl: "https://model.test", apiKey: "key" }),
    fetchImpl: async (_url, request) => {
      events.push(["fetch", JSON.parse(request.body).max_tokens]);
      return { ok: true, json: async () => ({
        choices: [{ message: { content: JSON.stringify({ samePerson: false, confidence: 0.9,
          recommendedAction: "keep_separate", reason: "different companies" }) } }],
        usage: { total_tokens: 9 }
      }) };
    }
  });
  const budget = {
    reserve: async (input) => { events.push(["reserve", input.operation]); return { ok: true, reservationId: "r1" }; },
    settle: async (input) => { events.push(["settle", input.status]); return { ok: true }; }
  };
  const result = await service.judgeDuplicatePair({
    left: { id: "a", title: "同名" }, right: { id: "b", title: "同名" }
  }, {
    modelCallBudget: budget,
    modelCallOutputTokenLimit: 321,
    modelCallOperationBudgets: { person_duplicate_judge: { maxCalls: 2, priorCalls: 0 } }
  });
  assert.equal(result.recommendedAction, "keep_separate");
  assert.deepEqual(events.slice(0, 3), [
    ["reserve", "person_duplicate_judge"], ["fetch", 321], ["settle", "succeeded"]
  ]);
});

test("person duplicate judge checkpoints its decision before successful settlement", async () => {
  const events = [];
  const context = {
    modelBusinessTaskId: "pair-task",
    modelCallOutputTokenLimit: 321,
    modelCallBudget: {
      reserve: async () => { events.push("reserve"); return { ok: true, reservationId: "r1" }; },
      settle: async ({ status }) => { events.push(`settle:${status}`); return { ok: true }; }
    },
    checkpointData: {},
    checkpoint: async (patch) => {
      events.push("checkpoint");
      context.checkpointData = { ...context.checkpointData, ...structuredClone(patch) };
      return { ok: true };
    }
  };
  let fetches = 0;
  const service = createPersonDuplicateAiJudgeService({
    getModelConfig: () => ({ provider: "test", model: "judge-v1", baseUrl: "https://model.test", apiKey: "key" }),
    fetchImpl: async () => {
      fetches += 1;
      events.push("fetch");
      return { ok: true, json: async () => ({
        choices: [{ message: { content: JSON.stringify({ samePerson: false, confidence: 0.95,
          recommendedAction: "keep_separate", survivorId: "", reason: "conflict",
          supportingSignals: [], conflictSignals: ["company"] }) } }], usage: { total_tokens: 9 }
      }) };
    }
  });
  const pair = { left: { id: "a", title: "同名" }, right: { id: "b", title: "同名" } };
  assert.equal((await service.judgeDuplicatePair(pair, context)).recommendedAction, "keep_separate");
  assert.deepEqual(events.slice(0, 4), ["reserve", "fetch", "checkpoint", "settle:succeeded"]);
  await service.judgeDuplicatePair(pair, context);
  assert.equal(fetches, 1);
});
