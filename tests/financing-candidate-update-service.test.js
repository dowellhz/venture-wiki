const test = require("node:test");
const assert = require("node:assert/strict");
const { createCandidateAutoIngestMarker } = require("../radar-company/financing-candidate-update-service.js");

test("candidate conflict never falls back to aggregate overwrite of a new job or published result", async () => {
  for (const current of [
    { id: "candidate", autoIngestJobId: "new-job" },
    { id: "candidate", workflow: { outcome: "published" }, entryId: "published-entry" }
  ]) {
    const before = structuredClone(current);
    const marker = createCandidateAutoIngestMarker({
      patchFinancingRadarCandidate: async () => null,
      readReconciledState: async () => { assert.fail("conflict must not trigger aggregate fallback"); },
      writeRadarState: async () => { assert.fail("must not overwrite authoritative state"); }
    });
    await assert.rejects(marker({ id: "candidate", autoIngestJobId: "old-job" }, {
      autoIngestJobId: "", autoIngestStatus: "retrying"
    }), { code: "RADAR_CANDIDATE_WRITE_CONFLICT", stage: "candidate-persist" });
    assert.deepEqual(current, before);
  }
});

test("candidate persistence errors propagate without a second write path", async () => {
  const marker = createCandidateAutoIngestMarker({
    patchFinancingRadarCandidate: async () => { throw new Error("database unavailable"); },
    writeRadarState: async () => assert.fail("must not write fallback")
  });
  await assert.rejects(marker({ id: "candidate" }, {}), /database unavailable/);
});

test("candidate marker returns the authoritative persisted candidate", async () => {
  const saved = { id: "candidate", autoIngestJobId: "new-job" };
  const marker = createCandidateAutoIngestMarker({ patchFinancingRadarCandidate: async () => saved });
  assert.equal(await marker({ id: "candidate" }, { autoIngestJobId: "new-job" }), saved);
});

test("success advances the caller snapshot so sequential guarded updates use the committed state", async () => {
  const candidate = { id: "candidate", autoIngestJobId: "" };
  let authoritative = structuredClone(candidate);
  const marker = createCandidateAutoIngestMarker({ patchFinancingRadarCandidate: async (expected, patch) => {
    assert.deepEqual(expected, authoritative);
    authoritative = { ...authoritative, ...patch };
    return structuredClone(authoritative);
  } });
  await marker(candidate, { autoIngestJobId: "new-job" });
  await marker(candidate, { autoIngestStatus: "running" });
  assert.deepEqual(candidate, authoritative);
});
