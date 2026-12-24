"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createCapabilityView, createRequiredCapabilityView
} = require("../storage/data-access/repository-capability-view.js");

test("a capability view preserves the owner and only exposes requested methods", () => {
  const repo = { value: 3, page() { return this.value; }, readAll() {} };
  const view = createCapabilityView(["page", "optional"], [null, repo]);
  assert.equal(view.page(), 3);
  assert.deepEqual(Object.keys(view), ["page"]);
  assert.ok(Object.isFrozen(view));
  assert.throws(() => createCapabilityView(["page"], { first: repo, second: repo }), /multiple Repository/);
});

test("required readers cannot silently fall back when a repository is missing", () => {
  assert.throws(() => createRequiredCapabilityView("api", ["page"], {}), {
    code: "DATA_ACCESS_CAPABILITY_MISSING", dataAccess: "api", missing: ["page"]
  });
});
