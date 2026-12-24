"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntityPreflightResolutionService
} = require("../identity/entity-preflight-resolution-service.js");

function request(overrides = {}) {
  return {
    entityType: "company",
    name: "北京市星辰科技有限公司",
    aliases: ["星辰科技"],
    scopeKey: "cn:candidate",
    subjectType: "ingest_draft",
    subjectId: "draft_1",
    subjectRevision: "revision_1",
    ...overrides
  };
}

test("entity preflight permits creation only after persisting an empty-candidate decision", async () => {
  const decisions = [];
  const service = createEntityPreflightResolutionService({
    findAliasCandidates: async () => [],
    recordResolutionDecision: async (decision) => {
      decisions.push(decision);
      return { ok: true };
    },
    now: () => "2026-10-05T00:00:00.000Z"
  });

  const result = await service.resolveBeforeCreate(request());

  assert.equal(result.ok, true);
  assert.equal(result.allowCreate, true);
  assert.equal(result.decision.outcome, "create_new");
  assert.equal(decisions.length, 1);
  assert.deepEqual(result.decision.evidence.queriedAliasKeys, ["星辰"]);
});

test("entity preflight retains ambiguous candidates for manual review without an assessor", async () => {
  const candidate = { identityId: "identity_1", canonicalResourceId: "entry_1" };
  const service = createEntityPreflightResolutionService({
    findAliasCandidates: async () => [candidate],
    recordResolutionDecision: async () => ({ ok: true })
  });

  const result = await service.resolveBeforeCreate(request());

  assert.equal(result.ok, true);
  assert.equal(result.allowCreate, false);
  assert.equal(result.requiresManualReview, true);
  assert.deepEqual(result.candidates, [candidate]);
});

test("entity preflight only auto-matches a returned candidate with strong evidence", async () => {
  const candidate = { identityId: "identity_1", canonicalResourceId: "entry_1" };
  const service = createEntityPreflightResolutionService({
    findAliasCandidates: async () => [candidate],
    assessCandidates: async () => ({
      outcome: "matched",
      identityId: "identity_1",
      confidence: 0.97,
      evidence: { registrationNumberMatch: true },
      reason: "same registration number"
    }),
    recordResolutionDecision: async () => ({ ok: true })
  });

  const result = await service.resolveBeforeCreate(request());

  assert.equal(result.ok, true);
  assert.equal(result.allowCreate, false);
  assert.equal(result.matchedIdentityId, "identity_1");
  assert.equal(result.decision.outcome, "matched");
});

test("entity preflight downgrades name-only or low-confidence matches to manual review", async () => {
  const candidate = { identityId: "identity_1", canonicalResourceId: "entry_1" };
  const service = createEntityPreflightResolutionService({
    findAliasCandidates: async () => [candidate],
    assessCandidates: async () => ({
      outcome: "matched",
      identityId: "identity_1",
      confidence: 0.89,
      evidence: {}
    }),
    recordResolutionDecision: async () => ({ ok: true })
  });

  const result = await service.resolveBeforeCreate(request());

  assert.equal(result.ok, true);
  assert.equal(result.requiresManualReview, true);
  assert.equal(result.decision.outcome, "manual_review");
});

test("entity preflight fails closed when its durable decision cannot be recorded", async () => {
  const service = createEntityPreflightResolutionService({
    findAliasCandidates: async () => [],
    recordResolutionDecision: async () => ({ ok: false, error: "database unavailable" })
  });

  const result = await service.resolveBeforeCreate(request());

  assert.equal(result.ok, false);
  assert.equal(result.code, "IDENTITY_RESOLUTION_PERSIST_FAILED");
  assert.match(result.error, /database unavailable/);
});

test("entity preflight deterministically links one exact strong external identifier", async () => {
  const candidate = { identityId: "identity_1", canonicalResourceId: "entry_1" };
  const service = createEntityPreflightResolutionService({
    findAliasCandidates: async () => [],
    findIdentifierCandidates: async (query) => {
      assert.equal(query.identifierKey, "91310000ABC123");
      return [candidate];
    },
    recordResolutionDecision: async () => ({ ok: true })
  });

  const result = await service.resolveBeforeCreate(request({
    record: { unifiedSocialCreditCode: "91310000-ABC123" }
  }));

  assert.equal(result.ok, true);
  assert.equal(result.matchedIdentityId, "identity_1");
  assert.equal(result.decision.confidence, 1);
  assert.equal(result.decision.reason, "exact strong external identifier match");
});
