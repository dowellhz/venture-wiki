"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  normalizeInvestorEntities,
  normalizeInvestorEntityType
} = require("../shared-company/funding/investor-entity-normalizer.js");

test("US investor entity normalizer preserves organizations, people, and unknown types", () => {
  const entities = normalizeInvestorEntities([
    { name: "Example Ventures", entityType: "organization", role: "lead" },
    { name: "Kunal Shah", entityType: "person", role: "participant" },
    { name: "Unclassified Backer", role: "participant" }
  ]);

  assert.deepEqual(entities.map(({ name, entityType }) => ({ name, entityType })), [
    { name: "Example Ventures", entityType: "organization" },
    { name: "Kunal Shah", entityType: "person" },
    { name: "Unclassified Backer", entityType: "unknown" }
  ]);
  assert.ok(entities.every((entity) => entity.id.startsWith("investor_") && entity.normalizedName));
});

test("US investor entity normalizer maps compatible model labels without guessing names", () => {
  assert.equal(normalizeInvestorEntityType("fund"), "organization");
  assert.equal(normalizeInvestorEntityType("angel"), "person");
  assert.equal(normalizeInvestorEntityType(""), "unknown");
  assert.equal(normalizeInvestorEntities("Kunal Shah")[0].entityType, "unknown");
});
