"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { create } = require("../frontend/feature-registry.js");

test("frontend feature registry resolves singleton features and exposes shell metadata", () => {
  let created = 0;
  const registry = create({
    features: [{
      id: "us-company",
      version: "1",
      routes: [{ path: "/us-company/*", view: "directory" }],
      navigation: [{ label: "海外企业", href: "/us-company", order: 20 }],
      create: (deps) => ({ deps, created: ++created })
    }]
  });

  const first = registry.resolve("us-company", { apiBase: "/api" });
  const second = registry.resolve("us-company", { apiBase: "/ignored" });

  assert.equal(first, second);
  assert.equal(first.created, 1);
  assert.deepEqual(registry.matchRoute("/us-company/acme"), {
    featureId: "us-company",
    route: { path: "/us-company/*", view: "directory" }
  });
  assert.deepEqual(registry.listNavigation(), [{
    featureId: "us-company",
    label: "海外企业",
    href: "/us-company",
    order: 20
  }]);
});

test("frontend feature registry rejects invalid and duplicate definitions", () => {
  const registry = create();
  registry.register({ id: "status", version: "1", create: () => ({}) });
  assert.throws(
    () => registry.register({ id: "status", version: "2", create: () => ({}) }),
    /already registered/
  );
  assert.throws(
    () => registry.register({ id: "Status Page", version: "1", create: () => ({}) }),
    /stable lowercase identifier/
  );
});

test("frontend feature registry owns preload, mount and unmount lifecycle", async () => {
  const calls = [];
  const registry = create({
    features: [{
      id: "operations",
      version: "1",
      preload: async () => calls.push("preload"),
      create: () => ({ name: "operations" }),
      mount: async (instance) => calls.push(`mount:${instance.name}`),
      unmount: async (instance) => calls.push(`unmount:${instance.name}`)
    }]
  });

  await registry.activate("operations");
  assert.equal(await registry.deactivate("operations"), true);
  assert.deepEqual(calls, ["preload", "mount:operations", "unmount:operations"]);
});
