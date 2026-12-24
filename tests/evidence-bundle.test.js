"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEvidenceBundle,
  createEvidenceBundleArtifact,
  verifyEvidenceBundleArtifact
} = require("../research/evidence-bundle.js");

const NOW = "2026-10-05T00:00:00.000Z";

test("evidence bundle normalizes sources and retains provider strategy boundaries", () => {
  const result = createEvidenceBundleArtifact({
    inputRevision: "input-1",
    collectedAt: NOW,
    subject: { kind: "company", id: "company-1", name: "Acme" },
    provenance: {
      producer: "company-research",
      strategy: "cn-chromium-search",
      providers: ["chromium-search"]
    },
    sources: [{
      url: "https://example.com/about",
      title: " About ",
      excerpt: " Acme builds reliable systems. ",
      entityRelevance: { decision: "accepted", confidence: 0.9 }
    }],
    claims: [{
      text: "Acme builds reliable systems",
      sourceUrls: ["https://example.com/about"],
      confidence: 0.9
    }]
  });

  assert.equal(result.bundle.schemaVersion, 1);
  assert.deepEqual(result.bundle.provenance.providers, ["chromium-search"]);
  assert.equal(result.bundle.sources[0].excerpts[0].text, "Acme builds reliable systems.");
  assert.deepEqual(result.bundle.claims[0].sourceIds, [result.bundle.sources[0].id]);
  assert.match(result.artifactRef.contentHash, /^sha256:[a-f0-9]{64}$/);
  assert.equal(verifyEvidenceBundleArtifact(result.bundle, result.artifactRef), true);
  assert.equal(Object.isFrozen(result.bundle.sources[0]), true);
});

test("evidence bundle drops dangling claim links and detects tampered artifacts", () => {
  const result = createEvidenceBundleArtifact({
    collectedAt: NOW,
    subject: { kind: "company", name: "Acme" },
    sources: [{ id: "source-1", url: "https://example.com" }],
    claims: [{ text: "Claim", sourceIds: ["source-1", "missing"] }]
  });

  assert.deepEqual(result.bundle.claims[0].sourceIds, ["source-1"]);
  assert.equal(verifyEvidenceBundleArtifact({ ...result.bundle, claims: [] }, result.artifactRef), false);
});

test("evidence bundle rejects invalid subject and artifact metadata", () => {
  assert.throws(() => createEvidenceBundle({ collectedAt: NOW }), /subject id or name/);
  assert.throws(() => createEvidenceBundle({
    collectedAt: NOW,
    subject: { kind: "company", name: "Acme" },
    artifactRefs: [{ contentHash: "bad" }]
  }), /sha256 digest/);
});
