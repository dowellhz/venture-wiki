"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFinancingCandidateLibraryRoutingService,
  shouldArchiveAsOverseas
} = require("../radar-company/financing-candidate-library-routing-service.js");

function overseasCandidate(overrides = {}) {
  return {
    id: "candidate_1",
    companyName: "Acme AI",
    sourceUrl: "https://example.com/acme",
    semanticNormalization: { status: "confirmed" },
    entityRouting: {
      status: "grounded",
      targetLibrary: "overseas",
      countryOrRegion: "德国",
      evidenceQuote: "总部位于德国柏林",
      confidence: 0.94
    },
    ...overrides
  };
}

test("domestic radar archives only high-confidence overseas entities with grounded evidence", async () => {
  const writes = [];
  const audits = [];
  const service = createFinancingCandidateLibraryRoutingService({
    persistCandidate: async (candidate, patch) => writes.push({ candidate, patch }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => new Date("2026-08-17T00:00:00.000Z")
  });
  const uncertain = overseasCandidate({
    id: "candidate_2",
    companyName: "Maybe Global",
    entityRouting: { targetLibrary: "overseas", status: "unknown", confidence: 0.99 }
  });

  const state = await service.routeCandidates({
    financingRadar: { candidates: [overseasCandidate(), uncertain] }
  });

  assert.equal(state.financingRadar.candidates[0].status, "已归档");
  assert.equal(state.financingRadar.candidates[0].archiveReason, "semantic-overseas-company");
  assert.equal(state.financingRadar.candidates[1].status, undefined);
  assert.equal(writes.length, 1);
  assert.equal(audits[0].type, "financing.radar.candidate.routed_overseas");
});

test("library routing does not infer geography from a name or low confidence", () => {
  assert.equal(shouldArchiveAsOverseas(overseasCandidate({
    entityRouting: { targetLibrary: "overseas", status: "grounded", confidence: 0.7 }
  })), false);
  assert.equal(shouldArchiveAsOverseas(overseasCandidate({
    semanticNormalization: { status: "pending" }
  })), false);
});
