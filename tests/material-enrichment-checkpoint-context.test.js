"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createMaterialEnrichmentCheckpointContext
} = require("../ingest/material-enrichment-checkpoint-context.js");

test("material enrichment routes model results to the material checkpoint and restores them", async () => {
  const materialCheckpoint = {
    publicEnrichment: { stage: "identity-review" },
    companyModelResult_existing: { stage: "response" }
  };
  const materialWrites = [];
  const parentWrites = [];
  const context = createMaterialEnrichmentCheckpointContext({
    context: {
      checkpointData: { jobState: { stage: "running" } },
      checkpoint: async (patch) => { parentWrites.push(patch); return { ok: true }; }
    },
    checkpointKey: "material-1",
    materialCheckpoint,
    checkpointManager: {
      patchMaterial: async (key, patch) => {
        materialWrites.push({ key, patch });
        Object.assign(materialCheckpoint, patch);
      }
    }
  });

  assert.deepEqual(context.checkpointData.companyModelResult_existing, { stage: "response" });
  assert.deepEqual(context.checkpointData.publicEnrichment, { stage: "identity-review" });
  const result = await context.checkpoint({
    companyModelResult_next: { stage: "response", value: "saved" },
    publicEnrichment: { stage: "ai-research" },
    jobState: { stage: "still-running" }
  });

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(materialWrites, [{
    key: "material-1",
    patch: {
      companyModelResult_next: { stage: "response", value: "saved" },
      publicEnrichment: { stage: "ai-research" }
    }
  }]);
  assert.deepEqual(parentWrites, [{ jobState: { stage: "still-running" } }]);
  assert.equal(context.checkpointData.companyModelResult_next.value, "saved");
});

test("material enrichment propagates a parent checkpoint conflict", async () => {
  const context = createMaterialEnrichmentCheckpointContext({
    context: { checkpoint: async () => ({ ok: false, conflict: true, error: "lost lease" }) },
    checkpointKey: "material-2",
    materialCheckpoint: {},
    checkpointManager: { patchMaterial: async () => {} }
  });
  assert.deepEqual(await context.checkpoint({ unrelated: true }), {
    ok: false,
    conflict: true,
    error: "lost lease"
  });
});

test("material enrichment refuses an unbounded collection of model checkpoints", async () => {
  const materialCheckpoint = Object.fromEntries(
    Array.from({ length: 32 }, (_, index) => [`companyModelResult_${index}`, { value: index }])
  );
  const context = createMaterialEnrichmentCheckpointContext({
    context: {},
    checkpointKey: "material-3",
    materialCheckpoint,
    checkpointManager: { patchMaterial: async () => assert.fail("over-limit checkpoint must not persist") }
  });
  await assert.rejects(
    context.checkpoint({ companyModelResult_overflow: { value: true } }),
    { code: "MATERIAL_MODEL_CHECKPOINT_LIMIT_EXCEEDED", retryable: false }
  );
});
