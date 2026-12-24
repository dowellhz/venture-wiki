"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildCompanyEvidenceArtifact
} = require("../ingest-pipeline/public-enrichment-evidence.js");

test("public enrichment evidence preserves upload, web and provider provenance", () => {
  const result = buildCompanyEvidenceArtifact({
    enrichedMaterial: {
      publicPages: [{ url: "https://example.com/news", title: "News", rawText: "Funding evidence" }],
      profileFirstResearch: { queryCount: 2 },
      requireSourceVerification: false
    },
    material: { id: "m1", companyId: "c1", title: "Acme upload", path: "file://acme.pdf" },
    uploadedText: "Uploaded facts",
    researchResult: { claims: [{ text: "Acme raised a round" }] },
    financingSupplement: { claims: [] },
    companyName: "Acme",
    context: {},
    checkpoint: {
      inputRevision: "input-v1",
      createdAt: "2026-10-05T00:00:00.000Z",
      designVersion: "design-v1",
      promptVersion: "prompt-v1",
      modelRevision: "model-v1"
    }
  });

  assert.equal(result.bundle.subject.name, "Acme");
  assert.equal(result.bundle.provenance.strategy, "cn-chromium-search");
  assert.equal(result.bundle.sources.length, 2);
  assert.equal(result.bundle.budget.searchCalls, 2);
  assert.equal(result.artifactRef.contentType, "application/json");
  assert.equal(result.artifactRef.kind, "research-evidence-bundle");
});

test("public enrichment evidence keeps overseas search provenance explicit", () => {
  const result = buildCompanyEvidenceArtifact({
    enrichedMaterial: { publicPages: [], profileFirstResearch: {}, requireSourceVerification: true },
    material: { title: "Acme" },
    uploadedText: "",
    researchResult: null,
    financingSupplement: null,
    companyName: "Acme",
    context: { ensearch: 1 },
    checkpoint: {
      inputRevision: "input-v1",
      createdAt: "2026-10-05T00:00:00.000Z",
      designVersion: "design-v1",
      promptVersion: "prompt-v1",
      modelRevision: "model-v1"
    }
  });

  assert.equal(result.bundle.provenance.strategy, "overseas-english-bing");
  assert.deepEqual(result.bundle.provenance.providers, ["bing-direct"]);
  assert.equal(result.bundle.completeness.status, "empty");
});
