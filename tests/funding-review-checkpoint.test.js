"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFundingReviewCheckpoint } = require("../shared-company/funding/funding-review-checkpoint.js");

function fixture() {
  let saved = {};
  const options = { config: { model: "m", baseUrl: "https://model.test", apiKey: "old" },
    messages: [{ role: "system", content: "prompt" }, { role: "user", content: "evidence" }] };
  const context = () => ({ modelCallBudget: {}, radarBusinessTaskId: "task", checkpointData: structuredClone(saved),
    checkpoint: async patch => { saved = structuredClone({ ...saved, ...patch }); return { ok: true }; } });
  return { options, context, reviews: [{ eventId: "e", decision: "reject", event: null, reason: "duplicate" }] };
}

test("funding review restores only compatible evidence/model/prompt results and ignores key rotation", async () => {
  const f = fixture();
  await createFundingReviewCheckpoint({ ...f.options, context: f.context() }).save(f.reviews);
  const restored = createFundingReviewCheckpoint({ ...f.options, context: f.context(), config: { ...f.options.config, apiKey: "new" } }).restore();
  assert.deepEqual(restored, f.reviews);
  restored[0].reason = "changed";
  assert.equal(createFundingReviewCheckpoint({ ...f.options, context: f.context() }).restore()[0].reason, "duplicate");
  for (const change of [ { config: { ...f.options.config, model: "other" } },
    { messages: [...f.options.messages, { role: "user", content: "new source" }] },
    { messages: [{ role: "system", content: "new prompt" }, f.options.messages[1]] } ]) {
    assert.equal(createFundingReviewCheckpoint({ ...f.options, ...change, context: f.context() }).restore(), null);
  }
});

test("unconfirmed saves, unresolved reviews and oversized artifacts never become completed checkpoints", async () => {
  const f = fixture();
  const checkpoint = createFundingReviewCheckpoint({ ...f.options, context: { ...f.context(), checkpoint: async () => ({ ok: false }) } });
  await assert.rejects(checkpoint.save(f.reviews));
  assert.equal(checkpoint.restore(), null);
  await assert.rejects(checkpoint.save([{ eventId: "e", decision: "unresolved" }]));
  await assert.rejects(checkpoint.save([{ ...f.reviews[0], reason: "x".repeat(262145) }]));
  assert.equal(checkpoint.restore(), null);
});
