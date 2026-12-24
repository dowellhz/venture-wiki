"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildSourceAcquisitionSnapshot,
  createUsCompanySourceAcquisitionService,
  stableAttemptId
} = require("../us-company/source-acquisition-service.js");

test("US source acquisition records discovered URLs before hydration with stable IDs", async () => {
  const writes = [];
  const service = createUsCompanySourceAcquisitionService({
    sourceProcessingService: {
      recordAttempts: async (owner, attempts) => {
        writes.push({ owner, attempts });
        return { ok: true };
      }
    },
    now: () => "2026-07-31T00:00:00.000Z"
  });
  const hook = service.createDiscoveryHook({ id: "candidate_1" });

  await hook([
    { url: "https://example.com/acme", title: "Acme", query: "Acme funding" },
    { url: "https://example.com/acme-2", title: "Acme 2", query: "Acme investors" }
  ]);

  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].owner, { ownerType: "us_company", ownerId: "candidate_1" });
  assert.deepEqual(writes[0].attempts.map((item) => item.status), ["pending", "pending"]);
  assert.equal(
    writes[0].attempts[0].id,
    stableAttemptId("candidate_1", "https://example.com/acme")
  );
});

test("US source acquisition does not count blocked fetches as completed evidence attempts", () => {
  const snapshot = buildSourceAcquisitionSnapshot({ id: "candidate_1" }, [
    {
      url: "https://example.com/acme",
      rawText: "Acme raised $20M from Example Ventures.",
      fetchStatus: "fetched"
    },
    {
      url: "https://investing.com/acme",
      rawText: "",
      fetchStatus: "failed",
      fetchError: "HTTP 403",
      infrastructureFailure: true
    }
  ], [
    {
      url: "https://example.com/acme",
      relevant: true,
      blocked: false,
      entityRelevance: { decision: "accepted" }
    },
    {
      url: "https://investing.com/acme",
      relevant: true,
      blocked: false,
      entityRelevance: { decision: "unknown" }
    }
  ], "2026-07-31T00:00:00.000Z");

  assert.equal(snapshot.fetched, 1);
  assert.equal(snapshot.fetchBlocked, 1);
  assert.equal(snapshot.infrastructureBlocked, true);
  assert.equal(snapshot.evidenceAttemptCompleted, false);
  assert.equal(snapshot.attempts[1].status, "fetch_blocked");
});

test("US source acquisition completes an evidence attempt after two readable sources", () => {
  const pages = [
    { url: "https://example.com/acme", rawText: "Acme company profile and funding." },
    { url: "https://news.example/acme", rawText: "Acme raised a Series A." }
  ];
  const classifications = pages.map((page) => ({
    url: page.url,
    relevant: true,
    blocked: false,
    entityRelevance: { decision: "accepted" }
  }));
  const snapshot = buildSourceAcquisitionSnapshot(
    { id: "candidate_1" },
    pages,
    classifications,
    "2026-07-31T00:00:00.000Z"
  );

  assert.equal(snapshot.fetched, 2);
  assert.equal(snapshot.evidenceAccepted, 2);
  assert.equal(snapshot.evidenceAttemptCompleted, true);
});
