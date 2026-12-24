"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("smoke fixture registry records and deduplicates exact fixture ids", async () => {
  const {
    readRegisteredSmokeFixtureIds,
    registerSmokeFixture
  } = await import("../scripts/smoke-fixture-lifecycle.mjs");
  const writes = [];
  await registerSmokeFixture("entry_smoke_one", "fixtures.txt", {
    appendFile: async (...args) => writes.push(args)
  });
  assert.deepEqual(writes, [["fixtures.txt", "entry_smoke_one\n", "utf8"]]);

  const ids = await readRegisteredSmokeFixtureIds("fixtures.txt", {
    readFile: async () => "entry_smoke_one\nnormal_entry\nentry_smoke_one\nentry_smoke_two\n"
  });
  assert.deepEqual(ids, ["entry_smoke_one", "entry_smoke_two"]);
});

test("smoke cleanup retries a committed delete until absence is observable", async () => {
  const { cleanupSmokeEntry } = await import("../scripts/smoke-fixture-lifecycle.mjs");
  let detailReads = 0;
  const client = {
    post: async () => response({ ok: true, deletedEntryId: "entry_smoke_retry" }),
    get: async () => {
      detailReads += 1;
      return response(detailReads === 1
        ? { ok: true, entry: { id: "entry_smoke_retry" } }
        : { ok: false, error: "Entry not found" });
    }
  };

  const result = await cleanupSmokeEntry(client, "entry_smoke_retry", {
    maxAttempts: 2,
    sleep: async () => {}
  });

  assert.equal(result.ok, true);
  assert.equal(detailReads, 2);
});

test("smoke cleanup refuses ids outside the disposable namespace", async () => {
  const { cleanupSmokeEntry } = await import("../scripts/smoke-fixture-lifecycle.mjs");
  await assert.rejects(() => cleanupSmokeEntry({}, "company_real"), /refusing to clean non-smoke entry/);
});

function response(payload) {
  return {
    ok: () => true,
    status: () => 200,
    text: async () => JSON.stringify(payload)
  };
}
