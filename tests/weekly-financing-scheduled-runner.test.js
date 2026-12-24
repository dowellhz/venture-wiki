"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const {
  createWeeklyFinancingScheduledRunner
} = require("../weekly-financing/weekly-financing-scheduled-runner.js");

test("target weekly schedule generates and publishes in process without synchronous delivery", async () => {
  let digest = null;
  const calls = [];
  const runner = createWeeklyFinancingScheduledRunner({
    rootDir: "/repo",
    storage: {
      join: path.join,
      readJson: async () => digest
    },
    weeklyFinancingService: {
      runResearchForDigest: async (options) => {
        calls.push(["generate", options]);
        digest = { id: "digest_1", research: { status: "completed" }, email: { status: "draft" } };
        return { ok: true, digestId: "digest_1" };
      },
      sendExistingDigestEmail: async () => {
        calls.push(["deliver"]);
        return { ok: true };
      }
    },
    publicationService: {
      publish: async (options) => {
        calls.push(["publish", options]);
        digest = { ...digest, publication: { status: "published" }, email: { status: "queued" } };
        return { ok: true, digest, entryRevision: 2 };
      }
    },
    durableDeliveryEnabled: () => true,
    variants: () => ["cn"]
  });
  const checkpoints = [];
  const result = await runner.run(schedule(), {
    signal: new AbortController().signal,
    checkpoint: async (value) => checkpoints.push(value)
  });

  assert.deepEqual(result.variants, ["cn"]);
  assert.deepEqual(calls.map(([kind]) => kind), ["generate", "publish"]);
  assert.equal(calls[0][1].context.signal instanceof AbortSignal, true);
  assert.deepEqual(checkpoints.map((item) => item.weeklyFinancingSchedule.status), ["generated", "published"]);
});

test("weekly schedule stops before work when the persisted job is cancelled", async () => {
  const controller = new AbortController();
  controller.abort(new Error("lease lost"));
  const runner = createWeeklyFinancingScheduledRunner({
    rootDir: "/repo",
    storage: { join: path.join, readJson: async () => null },
    weeklyFinancingService: {
      runResearchForDigest: async () => assert.fail("must not generate"),
      sendExistingDigestEmail: async () => assert.fail("must not deliver")
    },
    publicationService: { publish: async () => assert.fail("must not publish") },
    variants: () => ["cn"]
  });

  await assert.rejects(runner.run(schedule(), { signal: controller.signal }), /lease lost/);
});

test("weekly schedule propagates cancellation even when research returns a retained failure", async () => {
  const controller = new AbortController();
  const runner = createWeeklyFinancingScheduledRunner({
    rootDir: "/repo",
    storage: { join: path.join, readJson: async () => null },
    weeklyFinancingService: {
      runResearchForDigest: async () => {
        controller.abort(new Error("shutdown"));
        return { ok: false, error: "research cancelled" };
      },
      sendExistingDigestEmail: async () => assert.fail("must not deliver")
    },
    publicationService: { publish: async () => assert.fail("must not publish") },
    variants: () => ["cn", "overseas"]
  });

  await assert.rejects(runner.run(schedule(), { signal: controller.signal }), (error) => (
    error.name === "AbortError" && /shutdown/.test(error.message)
  ));
});

function schedule() {
  return {
    key: "weekly:2026-10-02",
    kind: "weekly",
    from: "2026-09-26",
    to: "2026-10-02",
    title: "融资周报"
  };
}
