"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { assessPaperAttribution } = require("../meeting-prep/meeting-prep-paper-attribution-service.js");

test("paper attribution confirms a structured person id match", () => {
  const result = assessPaperAttribution(
    { authors: [{ name: "Alice", personId: "person_1" }] },
    [{ id: "person_1", title: "Alice" }],
    { id: "company_1", title: "Acme" }
  );
  assert.equal(result.status, "confirmed");
  assert.equal(result.requiresReview, false);
});

test("paper attribution treats name-only matches as unverified", () => {
  const result = assessPaperAttribution(
    { authors: [{ name: "Alice" }] },
    [{ id: "person_1", title: "Alice" }],
    { id: "company_1", title: "Acme" }
  );
  assert.equal(result.status, "unverified");
  assert.deepEqual(result.signals, ["name"]);
});

test("paper attribution uses affiliation and employment time as supporting signals", () => {
  const result = assessPaperAttribution(
    { publicationYear: 2025, authors: [{ name: "Alice", affiliations: ["Acme"] }] },
    [{
      id: "person_1",
      title: "Alice",
      personFacts: [{
        factType: "work_experience",
        status: "accepted",
        value: { organization: "company_1", startDate: "2024", endDate: "2026" }
      }]
    }],
    { id: "company_1", title: "Acme" }
  );
  assert.equal(result.status, "probable");
  assert.deepEqual(result.signals, ["name", "company_affiliation", "employment_overlap"]);
});
