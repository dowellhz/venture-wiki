"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildFinancingDispatchRetry } = require("../radar-company/financing-dispatch-retry-policy.js");
const { createRadarAutoIngestFailureService } = require("../radar-company/financing-auto-ingest-failure-service.js");

test("pre-dispatch outage has its own durable budget and preserves content attempts and artifacts", async () => {
  const candidate = { autoIngestAttempts: 1, autoIngestDraftId: "draft", sourceIds: ["source"] };
  const service = () => createRadarAutoIngestFailureService({ now: () => 1000,
    markCandidateAutoIngest: async (_, patch) => Object.assign(candidate, patch) });
  for (let index = 0; index < 3; index++) {
    const result = await service().scheduleCandidateDispatchRetry(candidate, "health failed", { schedulingRecoveryMaxAttempts: index ? 99 : 3 });
    assert.equal(result.ok, true);
    assert.equal(result.attempts, index + 1);
    assert.equal(result.maxAttempts, 3);
    assert.equal(candidate.autoIngestAttempts, 1);
    assert.equal(candidate.autoIngestDraftId, "draft");
    assert.deepEqual(candidate.sourceIds, ["source"]);
  }
  assert.equal(candidate.autoIngestStatus, "failed");
  assert.equal(candidate.autoIngestNextRetryAt, "");
  assert.equal(candidate.workflow.blockingCode, "scheduling_budget_exhausted");
});

test("elapsed dispatch window stops retries without spending content budget", () => {
  const first = buildFinancingDispatchRetry({}, "offline", { schedulingRecoveryMaxAgeMs: 1000 }, 1000);
  const second = buildFinancingDispatchRetry(first.patch, "offline", { schedulingRecoveryMaxAgeMs: 999999 }, 2000);
  assert.equal(second.exhausted, true);
  assert.equal(second.patch.autoIngestAttempts, undefined);
});

test("bound or terminal candidates and corrupt counters cannot be mistaken for non-execution", () => {
  for (const candidate of [{ autoIngestJobId: "job" }, { workflow: { outcome: "published" } },
    { autoIngestDispatchRetry: { version: 1, attempts: -1 } }, { autoIngestDispatchRetry: { version: 1, attempts: "1" } }]) {
    assert.equal(buildFinancingDispatchRetry(candidate, "offline", {}, 1000).ok, false);
  }
});

test("a rejected candidate write does not report dispatch recovery as persisted", async () => {
  const service = createRadarAutoIngestFailureService({ now: () => 1000,
    markCandidateAutoIngest: async () => { throw new Error("candidate conflict"); } });
  await assert.rejects(service.scheduleCandidateDispatchRetry({}, "offline", {}), /candidate conflict/);
});


test("existing-company updates keep their company link while dispatch waits", () => {
  const result = buildFinancingDispatchRetry({ entryId: "company" }, "offline", {}, 1000);
  assert.equal(result.ok, true);
  assert.equal(result.patch.entryId, undefined);
});

test("runner health failure schedules dispatch recovery without sending an ingest request", async () => {
  const { createFinancingAutoIngestRunner } = require("../radar-company/financing-auto-ingest-runner.js");
  let state = { entries: [], jobs: [], financingRadar: { candidates: [{
    id: "candidate", companyName: "测试科技", sourceUrl: "https://example.com/round", financingDate: new Date().toISOString(),
    round: "A轮融资", amount: "数千万元", investors: "测试资本", sourceTitle: "测试科技完成A轮融资",
    sourceText: "测试科技是一家面向企业客户提供知识管理平台的公司。近日，测试科技完成A轮数千万元融资，本轮由测试资本领投。",
    autoIngestAttempts: 1
  }] } };
  let healthCalls = 0;
  const runner = createFinancingAutoIngestRunner({
    getRuntimeEnvValue: key => key === "FINANCING_RADAR_SERVER_HEALTH_ATTEMPTS" ? "1" : "",
    readReconciledState: async () => state,
    writeRadarState: async radar => { state = { ...state, financingRadar: radar }; },
    stateStore: { readState: async () => state, writeState: async next => { state = next; }, appendAuditEvent: async () => {} },
    fetch: async url => {
      assert.ok(String(url).endsWith("/api/health"), "no ingest HTTP request may be sent");
      healthCalls++;
      return { ok: false, status: 503, json: async () => ({ ok: false }) };
    }
  });
  await runner.autoIngestFinancingCandidates({ lookbackDays: 30, autoIngestMaxAttempts: 3,
    autoIngestMaxActiveJobs: 1, autoUpdateExisting: false, serverBaseUrl: "http://127.0.0.1:1234" });
  const candidate = state.financingRadar.candidates[0];
  assert.equal(healthCalls, 1);
  assert.equal(candidate.autoIngestAttempts, 1);
  assert.equal(candidate.autoIngestDispatchRetry.attempts, 1);
  assert.equal(candidate.autoIngestStatus, "retrying");
});
