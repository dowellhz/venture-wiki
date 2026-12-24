"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { reconcileExactSourceMatches } = require("../us-company/admin-enrichment-action-service.js");

test("US exact-source reconciliation never relinks entity-review candidates", () => {
  const sourceUrl = "https://news.example.com/funding-roundup";
  const blocked = {
    id: "candidate_blocked",
    nameEn: "Acme",
    status: "entity_review_required",
    entityReviewStatus: "required",
    automationBlocked: true,
    sourceUrl
  };
  const result = reconcileExactSourceMatches([blocked], [{
    id: "us_acme",
    title: "Acme",
    type: "US公司",
    sources: [{ url: sourceUrl }]
  }]);

  assert.equal(result.changed, false);
  assert.equal(result.linked, 0);
  assert.equal(result.candidates[0], blocked);
});

test("indexed exact-source matching keeps ambiguity and verifies names before linking", () => {
  const url = "https://news.example.com/round";
  const candidate = { id: "c", status: "discovered", nameEn: "Acme", sourceEvidence: [{ sourceUrl: url }] };
  const exact = { id: "one", title: "Acme", type: "US公司", sourceMaterials: [{ url }], sources: [{ url }] };
  const unrelated = { ...exact, id: "other", title: "Different company" };
  const unique = reconcileExactSourceMatches([candidate], [null, unrelated, exact]);
  assert.equal(unique.linked, 1);
  assert.equal(unique.candidates[0].linkedEntryId, "one");
  const ambiguous = reconcileExactSourceMatches([candidate], [exact, { ...exact, id: "two" }]);
  assert.equal(ambiguous.linked, 0);
  assert.equal(ambiguous.candidates[0], candidate);
  assert.equal(reconcileExactSourceMatches([candidate], [unrelated]).linked, 0);
});
