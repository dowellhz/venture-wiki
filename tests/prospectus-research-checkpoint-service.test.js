"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createNoopProspectusStore } = require("../industry-prospectus/prospectus-store-port.js");
const {
  buildIdentityHash,
  createProspectusResearchCheckpointService
} = require("../industry-prospectus/prospectus-research-checkpoint-service.js");

test("prospectus research checkpoint persists evidence and restores only the same filing identity", async () => {
  const store = createNoopProspectusStore();
  await store.upsertProspectus({ id: "prospectus_1", data: {}, updatedAt: "" });
  const metadata = {
    companyName: "基流科技",
    originalUrl: "https://example.com/filing.pdf",
    filingDate: "2026-04-29",
    pageCount: 100
  };
  const service = createProspectusResearchCheckpointService({
    prospectusStore: store,
    now: () => "2026-07-24T10:00:00.000Z"
  });
  const persisted = await service.persist({
    prospectusId: "prospectus_1",
    metadata,
    researchPlan: { queries: [{ id: "q1" }] },
    externalSources: [{ citationId: "W1", url: "https://example.com/source" }],
    researchDossier: { version: 4, evidence: [{ id: "e1" }], externalInsights: [{ accepted: true }] }
  });

  assert.equal(persisted.ok, true);
  const saved = await store.readProspectusById("prospectus_1");
  const restored = service.restore(saved.data.researchCheckpoint, metadata);
  assert.equal(restored.externalSources[0].citationId, "W1");
  assert.equal(restored.researchDossier.version, 4);
  assert.equal(restored.evidenceBundle.schemaVersion, 1);
  assert.equal(restored.evidenceBundle.provenance.strategy, "cn-external-research");
  assert.equal(restored.evidenceArtifactRef.kind, "research-evidence-bundle");
  assert.equal(service.restore(saved.data.researchCheckpoint, { ...metadata, filingDate: "2026-05-01" }), null);
});

test("prospectus restore derives a bundle for a compatible legacy dossier without new search", () => {
  const metadata = {
    companyName: "基流科技",
    originalUrl: "https://example.com/filing.pdf",
    filingDate: "2026-04-29",
    pageCount: 100
  };
  const service = createProspectusResearchCheckpointService();
  const legacy = {
    version: 1,
    stage: "evidence_ready",
    identityHash: buildIdentityHash(metadata),
    researchPlan: { queries: [] },
    externalSources: [{ citationId: "W1", url: "https://example.com/source" }],
    researchDossier: { version: 4, evidence: [], externalInsights: [] },
    completedAt: "2026-07-24T10:00:00.000Z"
  };

  const restored = service.restore(legacy, metadata);
  assert.equal(restored.evidenceBundle.schemaVersion, 1);
  assert.equal(restored.externalSources.length, 1);
});
