"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPublicationGenerationFixture } = require("../scripts/verification/publication-generation-fixture.cjs");
test("real generation fixture cannot search or generate when original budget preparation is denied", async () => {
  const blocked = { ok: false, code: "RADAR_MODEL_BUDGET_CONFLICT" };
  const fixture = createPublicationGenerationFixture({ id: "fixture", title: "测试公司",
    repository: { mode: "repository", loadContext: async () => assert.fail("must stop before data load") },
    modelBudgetContextService: { prepare: async () => blocked } });
  assert.equal(await fixture.service.ingestMaterials({ companyName: "测试公司", background: true }), blocked);
  assert.deepEqual(fixture.counters, { generations: 0, identityReviews: 0, searches: 0, preparationSearches: 0, targetedSearches: 0, archives: 0 });
});
