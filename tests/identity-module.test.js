"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createApplicationModuleCatalog } = require("../core/application-module-catalog.js");
const {
  ENTITY_IDENTITY_MODULE_CAPABILITIES,
  createEntityIdentityModule
} = require("../identity/module.js");

test("entity identity module exposes versioned register, lookup and decision contracts", async () => {
  const calls = [];
  const repository = {
    registerEntityIdentity: async (message) => { calls.push(["register", message]); return { ok: true }; },
    findEntityAliasCandidates: async (message) => { calls.push(["lookup", message]); return [{ identityId: "identity_1" }]; },
    findEntityIdentifierCandidates: async (message) => { calls.push(["identifier", message]); return []; },
    readEntityIdentityMetrics: async () => ({ activeIdentities: 1, duplicateCanonicalGroups: 0 }),
    splitEntityIdentityRedirect: async (message) => ({ ok: true, ...message }),
    upsertEntityRelationship: async (message) => ({ ok: true, ...message }),
    revokeEntityRelationship: async (message) => ({ ok: true, ...message }),
    listEntityRelationships: async () => [],
    findEntityIdentityByResource: async () => null,
    recordEntityResolutionDecision: async (message) => { calls.push(["decision", message]); return { ok: true }; }
  };
  const catalog = createApplicationModuleCatalog({
    capabilities: { [ENTITY_IDENTITY_MODULE_CAPABILITIES.REPOSITORY]: repository }
  });
  catalog.register(createEntityIdentityModule());
  await catalog.start();

  const candidates = await catalog.executeContract({
    kind: "query",
    name: "identity.alias-candidates",
    version: 1,
    message: { entityType: "person", aliasKey: "张伟" }
  });
  const resolution = await catalog.executeContract({
    kind: "command",
    name: "identity.resolve-before-create",
    version: 1,
    message: {
      entityType: "person",
      name: "张伟",
      scopeKey: "resource:draft_1",
      subjectType: "draft",
      subjectId: "draft_1",
      subjectRevision: "revision_1"
    }
  });

  assert.deepEqual(candidates, [{ identityId: "identity_1" }]);
  assert.equal(resolution.ok, true);
  assert.equal(resolution.requiresManualReview, true);
  assert.deepEqual(calls, [
    ["lookup", { entityType: "person", aliasKey: "张伟" }],
    ["lookup", { entityType: "person", aliasKey: "张伟", limit: 20 }],
    ["decision", resolution.decision]
  ]);
  assert.ok(catalog.getCapability(ENTITY_IDENTITY_MODULE_CAPABILITIES.SERVICE));
  assert.deepEqual(await catalog.listContributions("health")[0].value.read(), {
    activeIdentities: 1,
    duplicateCanonicalGroups: 0
  });
  const routeFactory = catalog.listContributions("api-route-factories")[0].value;
  const responses = [];
  const route = routeFactory.create({
    json: (_res, payload) => { responses.push(payload); return true; },
    logApi: () => {}
  });
  assert.equal(await route.handle(
    { method: "GET" },
    {},
    new URL("http://localhost/api/identity/metrics")
  ), true);
  assert.equal(responses[0].metrics.activeIdentities, 1);
  assert.deepEqual(catalog.describeContracts().map((contract) => contract.name), [
    "identity.project-investor-relationships",
    "identity.record-resolution",
    "identity.register",
    "identity.resolve-before-create",
    "identity.revoke-relationship",
    "identity.split-redirect",
    "identity.upsert-relationship",
    "identity.alias-candidates",
    "identity.by-resource",
    "identity.identifier-candidates",
    "identity.metrics",
    "identity.relationships"
  ]);
});
