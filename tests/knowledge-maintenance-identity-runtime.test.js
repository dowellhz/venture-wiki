"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createKnowledgeMaintenanceIdentityRuntime
} = require("../scripts/knowledge-maintenance-identity-runtime.js");

test("knowledge maintenance identity runtime uses dedicated postgres stores", async () => {
  const calls = [];
  const runtime = createKnowledgeMaintenanceIdentityRuntime({
    identityStore: {
      registerIdentity: async (...args) => calls.push(["registerIdentity", ...args])
    },
    relationshipStore: {
      findIdentityByResource: async (...args) => calls.push(["findIdentityByResource", ...args]),
      listRelationships: async (...args) => calls.push(["listRelationships", ...args]),
      upsertRelationship: async (...args) => calls.push(["upsertRelationship", ...args]),
      revokeRelationship: async (...args) => calls.push(["revokeRelationship", ...args])
    },
    readEntryById: async () => ({ id: "report-1", type: "报告", title: "Report" }),
    readUsCompanyFundingBundle: async () => null
  });
  const result = await runtime.entryIdentityProjection.projectPublishedEntry({ entryId: "report-1" });

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(typeof runtime.investorRelationshipProjection.projectUsCompanyFundingRelationships, "function");
  assert.deepEqual(calls, []);
});

test("knowledge maintenance identity runtime validates wiki store dependencies", () => {
  assert.throws(
    () => createKnowledgeMaintenanceIdentityRuntime({}),
    /identityStore\.registerIdentity is required/
  );
});
