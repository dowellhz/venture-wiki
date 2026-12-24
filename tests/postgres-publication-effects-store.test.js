"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { recordPublicationEffectsWithClient } = require("../storage/postgres/jobs/postgres-publication-effects-store.js");
test("publication job has stable identity and remaps merged person ids", async () => {
  let args;
  const id = await recordPublicationEffectsWithClient({ query: async (...values) => {
    args = values;
    return { rows: [{ job_type: "entry-publication-effects", same_payload: true }] };
  } }, {
    draftId: "draft", entryId: "committed", relatedIdMap: { temporary: "existing" },
    stableHash: value => { assert.deepEqual(value, { draftId: "draft", entryId: "committed" }); return "hash"; },
    publicationEffects: { version: 1, effects: [{ kind: "ceo-enrichment", personIds: ["temporary"] }] }
  });
  assert.equal(id, "job_publication_hash");
  assert.match(args[0], /ON CONFLICT \(id\) DO NOTHING/);
  assert.match(args[0], /RETURNING job_type/);
  assert.deepEqual(JSON.parse(args[1][2]).effects[0].personIds, ["existing"]);
  assert.equal(JSON.parse(args[1][3]).status, "queued");
});

test("publication job binds CEO recovery intent to the committed entry revision", async () => {
  let args;
  await recordPublicationEffectsWithClient({ query: async (...values) => {
    args = values;
    return { rows: [{ job_type: "entry-publication-effects", same_payload: true }] };
  } }, {
    draftId: "draft",
    entryId: "company",
    entryRevision: 9,
    relatedIdMap: {},
    stableHash: () => "hash",
    publicationEffects: {
      version: 1,
      effects: [{ kind: "ceo-recovery", initialFailure: { code: "CEO_EXTRACTION_FAILED" } }]
    }
  });
  const payload = JSON.parse(args[1][2]);
  assert.equal(payload.effects[0].entryRevision, 9);
  assert.equal(payload.effects[0].initialFailure.code, "CEO_EXTRACTION_FAILED");
});

test("publication job rejects an existing row with a different identity", async () => {
  let calls = 0;
  const client = { query: async () => {
    calls += 1;
    return calls === 1
      ? { rows: [] }
      : { rows: [{ job_type: "wiki-lint-remediation", same_payload: false }] };
  } };

  await assert.rejects(() => recordPublicationEffectsWithClient(client, {
    draftId: "draft",
    entryId: "company",
    relatedIdMap: {},
    stableHash: () => "collision",
    publicationEffects: { version: 1, effects: [] }
  }), error => error.code === "PUBLICATION_EFFECTS_JOB_IDENTITY_CONFLICT");
  assert.equal(calls, 2);
});

test("publication job accepts an idempotent existing row with the same payload", async () => {
  let calls = 0;
  const client = { query: async () => {
    calls += 1;
    return calls === 1
      ? { rows: [] }
      : { rows: [{ job_type: "entry-publication-effects", same_payload: true }] };
  } };

  const id = await recordPublicationEffectsWithClient(client, {
    draftId: "draft",
    entryId: "company",
    relatedIdMap: {},
    stableHash: () => "same",
    publicationEffects: { version: 1, effects: [] }
  });
  assert.equal(id, "job_publication_same");
  assert.equal(calls, 2);
});
