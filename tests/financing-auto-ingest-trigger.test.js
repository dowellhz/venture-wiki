"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createRadarAutoIngestTrigger
} = require("../radar-company/financing-auto-ingest-trigger.js");

test("radar request carries persisted business identity separately from its job attempt", async () => {
  let payload;
  const trigger = createRadarAutoIngestTrigger({ fetch: async (_url, options) => {
    payload = JSON.parse(options.body);
    return { ok: true, json: async () => ({ queued: true }) };
  } });
  await trigger.triggerIngestPipeline({ companyName: "测试科技", storageKey: "row",
    autoIngestTaskId: `financing-radar:v1:${"a".repeat(64)}` }, { serverBaseUrl: "http://test" }, "job2");
  assert.equal(payload.radarTask.attemptId, "job2");
  assert.equal(payload.radarTask.candidateKey, "row");
  assert.equal(payload.radarTask.taskId, `financing-radar:v1:${"a".repeat(64)}`);
});

test("financing auto ingest health check uses shared retry and reports actual attempts", async () => {
  let calls = 0;
  const delays = [];
  const trigger = createRadarAutoIngestTrigger({
    fetch: async () => ({ ok: ++calls === 3, status: 503 }),
    getRuntimeEnvValue: () => "3",
    healthRetryOptions: { sleep: async (ms) => { delays.push(ms); } }
  });
  const result = await trigger.checkIngestServer({ serverBaseUrl: "http://127.0.0.1:1234/" });
  assert.equal(result.ok, true);
  assert.equal(result.attempts, 3);
  assert.deepEqual(delays, [1000, 1000]);
});

test("financing auto ingest health check classifies exhausted transient failures", async () => {
  const trigger = createRadarAutoIngestTrigger({
    fetch: async () => { throw new TypeError("offline"); },
    getRuntimeEnvValue: () => "2",
    healthRetryOptions: { sleep: async () => {} }
  });
  const result = await trigger.checkIngestServer({ serverBaseUrl: "http://127.0.0.1:1234" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "unavailable");
  assert.equal(result.retryable, true);
  assert.equal(result.attempts, 2);
});
