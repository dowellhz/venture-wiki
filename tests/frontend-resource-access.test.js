"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const pendingAccess = require("../frontend/ingest-pending-state-access.js");
const radarAccess = require("../frontend/us-company/radar-resource-access.js");

test("ingest pending access supports internal and injected state", () => {
  const local = pendingAccess.create();
  assert.equal(local.pending(), null);
  assert.deepEqual(local.setPending({ id: 1 }), { id: 1 });
  let injected = { id: 2 };
  const external = pendingAccess.create({ getIngestPending: () => injected, setIngestPending: (value) => { injected = value; } });
  external.setPending({ id: 3 });
  assert.deepEqual(external.getPending(), { id: 3 });
});

test("US radar resource access exposes fallback and cached states", () => {
  const pageResourceStatus = { LOADING_WITHOUT_CACHE: "loading", IDLE: "idle" };
  const resources = new Map();
  const access = radarAccess.createRadarResourceAccess({
    resources, radarStatusKey: "radar", pageResourceStatus,
    getHydrating: () => true, getStatus: () => ({ count: 2 }),
    getSelectedCompanyId: () => " c-1 ", getSelectedCompanyLoading: () => false,
    getSelectedCompanyDetail: () => ({ id: "c-1" }), getSelectedCompanyError: () => ""
  });
  assert.equal(access.getHydrationResource().status, "loading");
  assert.deepEqual(access.getCompanyDetailResource().data, { id: "c-1" });
  assert.equal(access.getCompanyDetailResource("").status, "idle");
  resources.set("us-company-detail:c-1", { status: "ready", page: { id: "cached" } });
  assert.equal(access.getCompanyDetailResource().data.id, "cached");
  assert.equal(radarAccess.companyDetailKey(" x "), "us-company-detail:x");
});

test("US directory resource access delegates lifecycle and reports failures", () => {
  const calls = [];
  let actionResult;
  const access = radarAccess.createDirectoryResourceAccess({
    directoryResources: {
      getResource: (key) => ({ status: "ready", data: key }),
      shouldHydrate: ({ resourceKey }) => resourceKey === "fresh",
      begin: (key) => calls.push(["begin", key]),
      apply: (payload, key) => calls.push(["apply", key, payload]),
      fail: (error, key) => calls.push(["fail", key, error.message])
    },
    getRenderState: () => ({ rendered: true }),
    setActionResult: (value) => { actionResult = value; }
  });
  assert.equal(access.getDirectoryResource("companies").data, "companies");
  assert.equal(access.shouldHydrateDirectory({ resourceKey: "fresh" }), true);
  access.beginDirectoryHydration("companies");
  assert.deepEqual(access.applyHydratedDirectory({ count: 1 }, "companies"), { rendered: true });
  assert.deepEqual(access.failDirectoryHydration(new Error("offline"), "companies"), { rendered: true });
  assert.match(actionResult.error, /offline/);
  assert.equal(calls.length, 3);
});
