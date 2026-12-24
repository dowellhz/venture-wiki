"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createUsCompanyEnrichmentModelRuntimeService
} = require("../us-company/enrichment-model-runtime-service.js");

function createRepository(candidate) {
  let current = structuredClone(candidate);
  const saves = [];
  return {
    saves,
    current: () => structuredClone(current),
    repository: {
      findById: async (id) => current?.id === id ? structuredClone(current) : null,
      save: async (next, { expectedRevision, allowCreate } = {}) => {
        if (!current) {
          if (!allowCreate || Number(expectedRevision) !== 0) return { ok: false, code: "US_CANDIDATE_REVISION_CONFLICT" };
          current = { ...structuredClone(next), workflowRevision: 1 };
        } else {
          if (Number(expectedRevision) !== Number(current.workflowRevision || 0)) {
            return { ok: false, code: "US_CANDIDATE_REVISION_CONFLICT" };
          }
          current = { ...structuredClone(next), workflowRevision: Number(current.workflowRevision || 0) + 1 };
        }
        saves.push(structuredClone(current));
        return { ok: true, candidate: structuredClone(current), revision: current.workflowRevision };
      }
    }
  };
}

test("US enrichment runtime persists migration, reservations, artifacts and final candidate by revision", async () => {
  const fixture = createRepository({
    id: "candidate-1",
    workflowRevision: 3,
    enrichmentStatus: "running",
    enrichmentRunId: "attempt-1",
    enrichmentAttempts: 2,
    firstSeenAt: "2026-09-01T00:00:00.000Z"
  });
  let clock = Date.parse("2026-09-30T00:00:00.000Z");
  const runtime = createUsCompanyEnrichmentModelRuntimeService({
    repository: fixture.repository,
    now: () => clock
  });
  const prepared = await runtime.prepare(fixture.current());
  assert.equal(prepared.ok, true);
  assert.equal(prepared.context.radarBusinessTaskId, "us-company-enrichment:candidate-1");
  assert.equal(fixture.current().enrichmentModelExecution.modelBudget.migration.history.enrichmentAttempts, 2);

  const reservation = await prepared.context.modelCallBudget.reserve({
    operation: "us_company_radar_normalize",
    model: "test-model",
    requestRevision: "request-1",
    maxTokens: 100
  });
  assert.equal(reservation.ok, true);
  assert.equal(fixture.current().enrichmentModelExecution.modelBudget.calls.length, 1);

  const checkpoint = await prepared.context.checkpoint({ modelResult: { completed: true } });
  assert.equal(checkpoint.ok, true);
  assert.deepEqual(fixture.current().enrichmentModelExecution.checkpointData.modelResult, { completed: true });
  clock += 1;
  assert.equal((await prepared.context.modelCallBudget.settle({
    reservationId: reservation.reservationId,
    status: "succeeded",
    actualTokens: 42
  })).ok, true);

  assert.equal((await prepared.saveEnrichmentCheckpoint({
    stage: "primary_analysis",
    checkpointAt: "2026-09-30T00:00:00.000Z",
    sourceAcquisition: { discovered: 3, fetched: 2, evidenceAccepted: 1 }
  })).ok, true);
  const committed = await prepared.commit({
    id: "candidate-1",
    enrichmentStatus: "succeeded",
    enrichmentRunId: "",
    status: "enriched"
  });
  assert.equal(committed.ok, true);
  assert.equal(committed.candidate.status, "enriched");
  assert.equal(committed.candidate.enrichmentCheckpoint.stage, "primary_analysis");
  assert.equal(committed.candidate.enrichmentModelExecution.modelBudget.calls[0].actualTokens, 42);
  assert.equal(fixture.saves.length, 6);
});

test("US enrichment runtime rejects stale ownership and incompatible persisted budget identity", async () => {
  const stale = createRepository({ id: "c1", workflowRevision: 1, enrichmentStatus: "running", enrichmentRunId: "new" });
  const service = createUsCompanyEnrichmentModelRuntimeService({ repository: stale.repository });
  const lost = await service.prepare({ id: "c1", enrichmentStatus: "running", enrichmentRunId: "old" });
  assert.equal(lost.ok, false);
  assert.equal(lost.code, "US_ENRICHMENT_OWNER_CONFLICT");
  assert.equal(stale.saves.length, 0);

  const incompatible = createRepository({
    id: "c2",
    workflowRevision: 1,
    enrichmentStatus: "running",
    enrichmentRunId: "run",
    enrichmentModelExecution: { version: 99, taskId: "other", modelBudget: {}, checkpointData: {} }
  });
  const refused = await createUsCompanyEnrichmentModelRuntimeService({ repository: incompatible.repository })
    .prepare(incompatible.current());
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "US_ENRICHMENT_MODEL_BUDGET_MIGRATION_REQUIRED");
  assert.equal(incompatible.saves.length, 0);
});
