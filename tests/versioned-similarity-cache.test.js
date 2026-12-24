"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createVersionedSimilarityCache
} = require("../company-similarity/versioned-similarity-cache.js");

test("versioned similarity cache reuses corpus and results until the corpus version changes", async () => {
  let version = "v1";
  let corpusReads = 0;
  let computes = 0;
  const cache = createVersionedSimilarityCache({
    namespace: "test-similarity",
    readVersion: async () => version,
    readCorpus: async () => {
      corpusReads += 1;
      return [{ id: `company_${version}` }];
    }
  });
  const compute = async (corpus) => {
    computes += 1;
    return { companyId: corpus[0].id };
  };

  const first = await cache.run("company_1:5", compute);
  const second = await cache.run("company_1:5", compute);
  version = "v2";
  const third = await cache.run("company_1:5", compute);

  assert.deepEqual(first.value, { companyId: "company_v1" });
  assert.equal(first.cache.status, "miss");
  assert.equal(first.cache.corpusStatus, "miss");
  assert.equal(second.cache.status, "hit");
  assert.equal(second.cache.corpusStatus, "hit");
  assert.deepEqual(third.value, { companyId: "company_v2" });
  assert.equal(third.cache.status, "miss");
  assert.equal(third.cache.corpusVersion, "v2");
  assert.equal(corpusReads, 2);
  assert.equal(computes, 2);
});

test("versioned similarity cache bypasses caching without a version reader", async () => {
  let corpusReads = 0;
  let computes = 0;
  const cache = createVersionedSimilarityCache({
    readCorpus: async () => {
      corpusReads += 1;
      return [];
    }
  });

  const compute = async () => {
    computes += 1;
    return { ok: true };
  };
  const first = await cache.run("company_1", compute);
  const second = await cache.run("company_1", compute);

  assert.equal(first.cache.status, "bypass");
  assert.equal(second.cache.status, "bypass");
  assert.equal(corpusReads, 2);
  assert.equal(computes, 2);
});

test("versioned similarity cache coalesces concurrent corpus and result work", async () => {
  let releaseCorpus;
  let corpusReads = 0;
  let computes = 0;
  const corpusReady = new Promise((resolve) => {
    releaseCorpus = resolve;
  });
  const cache = createVersionedSimilarityCache({
    readVersion: async () => "v1",
    readCorpus: async () => {
      corpusReads += 1;
      await corpusReady;
      return [{ id: "company_1" }];
    }
  });
  const compute = async () => {
    computes += 1;
    return { ok: true };
  };

  const first = cache.run("company_1", compute);
  const second = cache.run("company_1", compute);
  releaseCorpus();
  await Promise.all([first, second]);

  assert.equal(corpusReads, 1);
  assert.equal(computes, 1);
});
