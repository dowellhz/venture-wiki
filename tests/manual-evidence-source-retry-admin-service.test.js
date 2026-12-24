"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createManualEvidenceSourceRetryAdminService
} = require("../radar-company/manual-evidence-source-retry-admin-service.js");

test("source retry admin uses authenticated actor and audits a successful bounded grant", async () => {
  let request; const events = [];
  const service = createManualEvidenceSourceRetryAdminService({
    store: {
      readManualEvidenceSourceRecoveryRetry: async input => ({ ok: true, ...input, revision: 4 }),
      grantManualEvidenceSourceRecoveryRetry: async input => { request = input; return { ok: true,
        intentId: input.intentId, phase: input.phase, candidateKey: "candidate", revision: 5, manualGrants: 1 }; }
    },
    audit: { record: async (type, detail) => events.push({ type, detail }) }
  });
  assert.equal((await service.preview({ intentId: "a".repeat(64), phase: "reconcile" })).revision, 4);
  const result = await service.grant({ intentId: "a".repeat(64), phase: "reconcile", expectedRevision: 4,
    actor: "forged", evidence: "存储已恢复" }, { actor: "authenticated" });
  assert.equal(result.ok, true); assert.equal(request.actor, "authenticated");
  assert.equal(events[0].type, "financing.radar.source_recovery_retry_granted");
});

test("source retry admin requires authenticated actor and review evidence", async () => {
  const service = createManualEvidenceSourceRetryAdminService({ store: {
    grantManualEvidenceSourceRecoveryRetry: async () => assert.fail("must not write")
  } });
  assert.equal((await service.grant({ evidence: "checked" }, {})).code, "RADAR_SOURCE_RETRY_GRANT_INVALID");
  assert.equal((await service.grant({}, { actor: "admin" })).code, "RADAR_SOURCE_RETRY_GRANT_INVALID");
});
