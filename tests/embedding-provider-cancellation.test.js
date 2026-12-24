"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEmbeddingProvider } = require("../rag/embedding-rag/embedding-provider.js");
test("embedding cancellation during response body stops work without disabling the provider", async () => {
  const parent = new AbortController(); const reason = new Error("RAG deadline"); let calls = 0;
  const provider = createEmbeddingProvider({
    readLocalEmbeddingConfig: () => ({ enabled: false }),
    readEmbeddingConfig: () => ({ enabled: true, endpoint: "https://model.test/embeddings", model: "m", provider: "fixture" }),
    audit: { record: () => assert.fail("cancellation is not a provider outage") },
    fetchImpl: async (_url, options) => {
      calls++;
      if (calls === 1) return { ok: true, json: () => new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
        parent.abort(reason);
      }) };
      return { ok: true, json: async () => ({ data: [{ index: 0, embedding: [1, 0] }] }) };
    }
  });
  await assert.rejects(provider.embedTexts(["evidence"], { signal: parent.signal }), error => error === reason);
  assert.equal(provider.resolveProviderName(), "fixture");
  assert.deepEqual(await provider.embedTexts(["next request"]), [[1, 0]]);
  await assert.rejects(provider.embedTexts(["cancelled"], { signal: parent.signal }), error => error === reason);
  assert.equal(calls, 2);
});
