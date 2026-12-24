"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("smoke playwright harness creates uniquely marked disposable entries", async () => {
  const { createSmokeEntry } = await import("../scripts/smoke-playwright-harness.mjs");
  const entry = createSmokeEntry("run_1");

  assert.equal(entry.id, "entry_smoke_run_1");
  assert.equal(entry.status, "已发布");
  assert.ok(entry.tags.includes("smoke-fixture"));
});

test("smoke playwright harness always deletes fixture after a failed journey", async () => {
  const { withSmokeEntry } = await import("../scripts/smoke-playwright-harness.mjs");
  const calls = [];
  const client = {
    async post(path, options) {
      calls.push(path);
      if (path === "/api/entries/delete") {
        assert.equal(options.data.responseMode, "compact");
      }
      return mockResponse({ ok: true, entryId: "entry_smoke_run_2" });
    },
    async get(path) {
      calls.push(path.split("?")[0]);
      return mockResponse({ ok: false, error: "Entry not found" });
    }
  };

  await assert.rejects(() => withSmokeEntry(client, async () => {
    throw new Error("journey failed");
  }, { id: "entry_smoke_run_2", title: "Fixture", type: "公司" }), /journey failed/);

  assert.deepEqual(calls, ["/api/entries/create", "/api/entries/delete", "/api/entries/detail"]);
});

test("smoke playwright harness cleans a fixture when create response times out after persistence", async () => {
  const { withSmokeEntry } = await import("../scripts/smoke-playwright-harness.mjs");
  const calls = [];
  const client = {
    async post(path, options) {
      calls.push(path);
      if (path === "/api/entries/create") {
        assert.equal(options.data.responseMode, "compact");
        throw new Error("Timeout 30000ms exceeded");
      }
      return mockResponse({ ok: true, deletedEntryId: "entry_smoke_timeout" });
    },
    async get(path) {
      calls.push(path.split("?")[0]);
      return mockResponse({ ok: false, error: "Entry not found" });
    }
  };

  await assert.rejects(() => withSmokeEntry(client, async () => {
    throw new Error("journey must not run");
  }, {
    id: "entry_smoke_timeout",
    title: "Smoke Fixture timeout",
    type: "公司",
    tags: ["公司", "smoke-fixture"]
  }), /Timeout 30000ms exceeded/);

  assert.deepEqual(calls, ["/api/entries/create", "/api/entries/delete", "/api/entries/detail"]);
});

test("smoke playwright harness can clean through an independent authenticated context", async () => {
  const { withSmokeEntry } = await import("../scripts/smoke-playwright-harness.mjs");
  const cleaned = [];
  const client = {
    post: async (path) => {
      if (path === "/api/entries/delete") throw new Error("page request context is unusable");
      return mockResponse({ ok: true, entryId: "entry_smoke_fresh_context" });
    }
  };

  const result = await withSmokeEntry(client, async () => "journey-result", {
    id: "entry_smoke_fresh_context",
    title: "Smoke Fixture fresh context",
    type: "公司",
    tags: ["公司", "smoke-fixture"]
  }, {
    cleanupEntry: async (entryId) => cleaned.push(entryId)
  });

  assert.equal(result, "journey-result");
  assert.deepEqual(cleaned, ["entry_smoke_fresh_context"]);
});

test("smoke playwright harness can validate a successful page response without reading its evicted body", async () => {
  const { assertResponseOk } = await import("../scripts/smoke-playwright-harness.mjs");
  let bodyRead = false;

  await assert.doesNotReject(() => assertResponseOk({
    ok: () => true,
    status: () => 200,
    text: async () => {
      bodyRead = true;
      throw new Error("response body was evicted");
    }
  }, "entry update"));

  assert.equal(bodyRead, false);
});

function mockResponse(payload) {
  return {
    ok: () => true,
    status: () => 200,
    text: async () => JSON.stringify(payload)
  };
}
