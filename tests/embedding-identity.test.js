"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeEmbeddingIdentity, embeddingIdentityKey, embedWithIdentity } = require("../shared-ai/embedding-identity.js");

test("embedding identity includes content revision and preserves legacy absence", () => {
  assert.equal(embeddingIdentityKey(normalizeEmbeddingIdentity(null)), "");
  const identity = { provider: "local", model: "/model", dimensions: 2, revision: "v1" };
  assert.notEqual(embeddingIdentityKey(identity), embeddingIdentityKey({ ...identity, revision: "v2" }));
});

test("vector identity comes from the producing call, not subsequent provider state", async () => {
  const identity = { provider: "local", model: "/model", dimensions: 2, revision: "v1" };
  const result = await embedWithIdentity({
    embedTextsWithIdentity: async () => ({ vectors: [[1, 0]], identity }),
    resolveEmbeddingIdentity: () => assert.fail("mutable provider state must not relabel vectors")
  }, ["evidence"]);
  assert.deepEqual(result, { vectors: [[1, 0]], identity });
});

test("legacy adapters support asynchronous identity resolution", async () => {
  const identity = { provider: "test", model: "embed", dimensions: 2 };
  const result = await embedWithIdentity({ embedTexts: async () => [[0, 1]],
    resolveEmbeddingIdentity: async () => identity }, ["evidence"]);
  assert.deepEqual(result.identity, identity);
});

test("two embedding providers isolate live configuration and keep index keys stable across credential changes", async () => {
  const { createEmbeddingProvider } = require("../rag/embedding-rag/embedding-provider.js");
  const makeProvider = settings => createEmbeddingProvider({
    readRuntimeEnv: key => settings[key],
    fetchImpl: async () => ({ ok: true, json: async () => ({ data: [{ index: 0, embedding: [1, 2] }] }) })
  });
  const settings = {
    LOCAL_EMBEDDING_DISABLED: "1", EMBEDDING_ENDPOINT: "https://example.test/embeddings",
    EMBEDDING_API_KEY: "fixture", EMBEDDING_MODEL: "model-a"
  };
  const first = makeProvider(settings);
  const second = makeProvider({ ...settings, EMBEDDING_MODEL: "model-b" });
  const key = async provider => embeddingIdentityKey(await provider.resolveEmbeddingIdentity());
  const original = await key(first);
  const other = await key(second);
  assert.notEqual(original, other);
  assert.equal(embeddingIdentityKey((await embedWithIdentity(first, ["evidence"])).identity), original);
  settings.EMBEDDING_API_KEY = "rotated-fixture";
  assert.equal(await key(first), original);
  settings.EMBEDDING_ENDPOINT = "https://other.test/embeddings";
  assert.notEqual(await key(first), original);
  assert.equal(await key(second), other);
  assert.equal(require("../rag/embedding-identity.js").embeddingIdentityKey, embeddingIdentityKey);
});
