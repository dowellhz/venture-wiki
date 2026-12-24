"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createManualEvidenceFetchCheckpoint } = require("../radar-company/manual-evidence-fetch-checkpoint.js");
const pages = [{ url: "https://one.test/actual", text: "confirmed source" }];
const snapshot = { ref: "snapshot", digest: "digest", byteSize: 20 };
const candidate = { id: "candidate", companyName: "Company", sourceTextSnapshot: snapshot };
function factory(progress, overrides = {}) {
  return createManualEvidenceFetchCheckpoint({ candidate, urls: ["https://one.test", "https://two.test"], config: {},
    context: { manualEvidenceProgress: progress, persistEvidenceProgress: async () => ({ ok: true }) },
    readPages: async () => pages, savePages: async () => candidate, ...overrides });
}
async function savedProgress() {
  let progress;
  const checkpoint = factory(null, { context: { persistEvidenceProgress: async (_candidate, saved) => { progress = saved; return { ok: true }; } } });
  await checkpoint.save({ pages, completed: [{ url: "https://one.test", sourceUrl: pages[0].url }], failures: [] });
  return progress;
}
test("fetch checkpoints restore successful URL redirects and reuse unaffected URLs when a request expands", async () => {
  const progress = await savedProgress();
  const result = await factory(progress, { urls: ["https://one.test", "https://three.test"] }).restore();
  assert.deepEqual(result.pages, pages); assert.equal(result.completed[0].url, "https://one.test");
  assert.equal(await factory(progress, { candidate: { ...candidate, companyName: "Different" } }).restore(), null);
  assert.equal(await factory(progress, { config: { manualEvidenceMinPageChars: 300 } }).restore(), null);
});
test("fetch restore refuses missing bodies, stale source versions and malformed progress", async () => {
  const progress = await savedProgress();
  await assert.rejects(factory(progress, { readPages: async () => [] }).restore(), /正文不可恢复/);
  await assert.rejects(factory(progress, { candidate: { ...candidate, sourceTextSnapshot: { ...snapshot, digest: "changed" } } }).restore(), /版本冲突/);
  await assert.rejects(factory({ ...progress, completed: [...progress.completed, ...progress.completed] }).restore(), /进度无效/);
});
test("fetch checkpoint rejection preserves the prepared source reference and stops the caller", async () => {
  const checkpoint = factory(null, { context: { persistEvidenceProgress: async () => ({ ok: false, error: "lease lost" }) } });
  await assert.rejects(checkpoint.save({ pages, completed: [], failures: [] }), error => {
    assert.equal(error.message, "lease lost"); assert.deepEqual(error.preparedEvidence.candidate, candidate); return true;
  });
});
test("fetch reservations persist before work and survive input revision changes", async () => {
  let progress;
  const make = (previous, companyName = "Company") => factory(previous, {
    candidate: { ...candidate, companyName },
    context: { manualEvidenceProgress: previous, persistEvidenceProgress: async (_candidate, saved) => { progress = saved; return { ok: true }; } }
  });
  const state = { pages: [], failures: [], completed: [] };
  await make(null).save(state);
  assert.deepEqual(progress.fetchBudget.attempts, []);
  for (let i = 0; i < 3; i++) await make(progress, `revision-${i}`).reserve("https://one.test", state);
  await assert.rejects(make(progress, "another revision").reserve("https://one.test", state), error => error.code === "RADAR_EVIDENCE_FETCH_BUDGET_EXHAUSTED");
  assert.equal(progress.fetchBudget.attempts.length, 3);
});
test("unconfirmed reservations and legacy unknown budgets stop before fetching", async () => {
  const state = { pages: [], failures: [], completed: [] };
  await assert.rejects(factory(null, { context: { persistEvidenceProgress: async () => ({ ok: false, error: "lease lost" }) } }).reserve("https://one.test", state), /lease lost/);
  const progress = await savedProgress(); delete progress.fetchBudget;
  await assert.rejects(factory(progress).reserve("https://one.test", state), error => error.code === "RADAR_EVIDENCE_FETCH_HISTORY_REQUIRED");
});
test("completed progress is passed to source publication before candidate checkpoint acknowledgement", async () => {
  const events = []; let stored;
  const checkpoint = factory(null, { context: { persistEvidenceProgress: async (_candidate, progress) => {
    events.push("checkpoint"); assert.deepEqual(progress.completed, stored.completed); return { ok: true };
  } }, savePages: async (_pages, _failures, context) => { events.push("source"); stored = context.sourceRetentionProgress; return candidate; } });
  await checkpoint.save({ pages, failures: [], completed: [{ url: "https://one.test", sourceUrl: pages[0].url }] });
  assert.deepEqual(events, ["source", "checkpoint"]); assert.equal(stored.version, 1);
  assert.match(stored.requestKey, /^[a-f0-9]{64}$/); assert.deepEqual(stored.fetchBudget.attempts, []);
});
