"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createRerankerService } = require("../rag/reranker-service.js");

test("reranker caches document scores and exposes cache trace", async () => {
  let calls = 0;
  const service = createRerankerService({
    enabled: true,
    model: "test-model",
    execute: async (_python, _args, options) => {
      calls += 1;
      const payload = JSON.parse(options.input);
      assert.deepEqual(payload.documents, ["weak", "strong"]);
      return { stdout: JSON.stringify({ scores: [0.1, 0.9] }) };
    }
  });
  const input = [{ id: "weak", text: "weak" }, { id: "strong", text: "strong" }];

  const first = await service.rerankWithTrace({
    query: "company funding",
    items: input
  });
  const second = await service.rerankWithTrace({
    query: "company funding",
    items: input
  });

  assert.deepEqual(first.items.map((item) => item.id), ["strong", "weak"]);
  assert.equal(first.trace.status, "live");
  assert.equal(first.trace.cacheMisses, 2);
  assert.equal(second.trace.status, "cache");
  assert.equal(second.trace.cacheHits, 2);
  assert.equal(calls, 1);
});

test("reranker degrades one failed call without permanently disabling later calls", async () => {
  const audits = [];
  let calls = 0;
  const service = createRerankerService({
    enabled: true,
    execute: async () => {
      calls += 1;
      if (calls === 1) throw new Error("temporary model failure");
      return { stdout: JSON.stringify({ scores: [0.2, 0.8] }) };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  const input = [{ id: "first", text: "first" }, { id: "second", text: "second" }];

  const failed = await service.rerankWithTrace({ query: "q", items: input });
  const recovered = await service.rerankWithTrace({ query: "q", items: input });

  assert.equal(failed.trace.status, "failed");
  assert.deepEqual(failed.items.map((item) => item.id), ["first", "second"]);
  assert.equal(service.isEnabled(), true);
  assert.equal(recovered.trace.status, "live");
  assert.deepEqual(recovered.items.map((item) => item.id), ["second", "first"]);
  assert.equal(service.lastFailureReason(), "");
  assert.equal(audits[0].type, "rag.reranker.failure");
  assert.equal(audits[0].detail.degraded, true);
});

test("reranker disables an unavailable process runtime before spawning", async () => {
  const audits = [];
  const service = createRerankerService({
    enabled: true,
    python: "/missing/python",
    runner: "/missing/reranker.py",
    validateRuntime: () => ({
      ok: false,
      reason: "reranker Python executable is unavailable: /missing/python"
    }),
    processClient: null,
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  const input = [{ id: "first", text: "first" }, { id: "second", text: "second" }];

  const first = await service.rerankWithTrace({ query: "q", items: input });
  const second = await service.rerankWithTrace({ query: "q", items: input });

  assert.equal(service.isEnabled(), false);
  assert.match(service.disabledReason(), /unavailable.*missing\/python/);
  assert.equal(first.trace.status, "disabled");
  assert.equal(second.trace.status, "disabled");
  assert.equal(audits.length, 0);
});

test("reranker cancellation propagates without caching late scores or degrading the provider", async () => {
  const controller = new AbortController(), reason = new Error("RAG deadline");
  let calls = 0;
  const service = createRerankerService({ enabled: true, model: "fixture",
    appendAuditEvent: () => assert.fail("cancellation must not be reported as provider failure"),
    execute: async () => { calls++; if (calls === 1) controller.abort(reason); return { stdout: '{"scores":[0.1,0.9]}' }; }
  });
  const input = { query: "query", items: [{ text: "one" }, { text: "two" }] };
  await assert.rejects(service.rerankWithTrace({ ...input, signal: controller.signal }), error => error === reason);
  assert.equal(service.lastFailureReason(), "");
  const next = await service.rerankWithTrace(input);
  assert.equal(next.trace.status, "live"); assert.equal(calls, 2);
  await assert.rejects(service.rerankWithTrace({ ...input, signal: controller.signal }), error => error === reason);
  assert.equal(calls, 2);
});
