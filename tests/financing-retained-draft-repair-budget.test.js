"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { reserveRetainedDraftRepair } = require("../radar-company/financing-retained-draft-repair-budget.js");

test("repair budget is persisted before work, survives crashes and remains stage-specific", async () => {
  let saved;
  const deps = { candidate: { id: "c" }, plan: { stage: "body_repair" }, now: () => "now",
    persist: async (_, patch) => { saved = patch.autoIngestReviewRecovery; return { ok: true }; } };
  assert.equal((await reserveRetainedDraftRepair(deps)).allowed, true);
  assert.equal(saved.stageAttempts.body_repair, 1);
  assert.equal((await reserveRetainedDraftRepair({ ...deps, recovery: saved })).allowed, true);
  assert.equal((await reserveRetainedDraftRepair({ ...deps, recovery: saved })).allowed, false);
  assert.equal(saved.status, "retry-exhausted");
  assert.equal((await reserveRetainedDraftRepair({ ...deps, recovery: saved, plan: { stage: "source_evidence" } })).allowed, true);
  await assert.rejects(reserveRetainedDraftRepair({ ...deps, persist: async () => ({ ok: false }) }), /预算保存失败/);
});

test("repair limits survive changed configuration and invalid history never reserves work", async () => {
  let saved;
  const deps = { candidate: { id: "c" }, plan: { stage: "body_repair" }, now: () => "now",
    persist: async (_, patch) => { saved = patch.autoIngestReviewRecovery; return { ok: true }; } };
  await reserveRetainedDraftRepair({ ...deps, maxAttempts: 1 });
  assert.equal(saved.stageLimits.body_repair, 1);
  assert.equal((await reserveRetainedDraftRepair({ ...deps, recovery: saved, maxAttempts: 999 })).allowed, false);
  assert.equal(saved.stageAttempts.body_repair, 1);
  assert.equal((await reserveRetainedDraftRepair({ ...deps,
    recovery: { stageAttempts: { body_repair: 2 } }, maxAttempts: 999 })).allowed, false);
  assert.equal(saved.stageLimits.body_repair, 2);
  for (const value of [-1, 0.5, "1", NaN]) {
    await assert.rejects(reserveRetainedDraftRepair({ ...deps,
      recovery: { stageAttempts: { body_repair: value } },
      persist: async () => assert.fail("invalid history must remain unchanged")
    }), { code: "RADAR_RETAINED_REPAIR_BUDGET_INVALID" });
  }
});

test("repair reservation records the verified retained draft binding before independent approval", async () => {
  await reserveRetainedDraftRepair({ candidate: { id: "c" }, recovery: { draftId: "verified-draft" },
    plan: { stage: "gate_reaudit" }, now: () => "now", persist: async (_, patch) => {
      assert.equal(patch.autoIngestDraftId, "verified-draft");
      assert.equal(patch.autoIngestReviewRecovery.stageAttempts.gate_reaudit, 1);
      return { ok: true };
    } });
});
