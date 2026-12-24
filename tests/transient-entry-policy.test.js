"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  isSmokeFixtureEntry,
  isSmokeFixtureEvent,
  isValidSmokeFixtureCreation,
  isValidSmokeFixtureUpdate
} = require("../shared/transient-entry-policy.js");

test("transient entry policy requires both the reserved id and smoke tag", () => {
  const fixture = { id: "entry_smoke_run", tags: ["公司", "smoke-fixture"] };
  assert.equal(isSmokeFixtureEntry(fixture), true);
  assert.equal(isSmokeFixtureEvent({ entry: fixture }), true);
  assert.equal(isSmokeFixtureEntry({ id: "entry_smoke_run", tags: ["公司"] }), false);
  assert.equal(isSmokeFixtureEntry({ id: "company_real", tags: ["smoke-fixture"] }), false);
  assert.equal(isSmokeFixtureEntry(), false);
  assert.equal(isSmokeFixtureEntry({ id: "entry_smoke_run", tags: "smoke-fixture" }), false);
  assert.equal(isSmokeFixtureEvent(), false);
  assert.equal(isValidSmokeFixtureCreation({
    ...fixture,
    title: "Smoke Fixture run",
    type: "公司",
    status: "已发布",
    sourceIds: []
  }), true);
  assert.equal(isValidSmokeFixtureCreation({
    ...fixture,
    title: "真实公司",
    type: "公司",
    status: "已发布"
  }), false);
  assert.equal(isValidSmokeFixtureCreation({ ...fixture, title: "Smoke Fixture run", type: "人物", status: "已发布" }), false);
  assert.equal(isValidSmokeFixtureCreation({ ...fixture, title: "Smoke Fixture run", type: "公司", status: "草稿" }), false);
  assert.equal(isValidSmokeFixtureCreation({ ...fixture, title: "Smoke Fixture run", type: "公司", status: "已发布", sourceIds: ["source_1"] }), false);
  assert.equal(isValidSmokeFixtureCreation({ ...fixture, title: "Smoke Fixture run", type: "公司", status: "已发布" }), true);
  assert.equal(isValidSmokeFixtureUpdate({
    ...fixture,
    title: "Smoke Fixture run",
    type: "公司",
    status: "已发布",
    sourceIds: []
  }, {
    title: "Smoke Fixture updated",
    summary: "updated",
    tags: ["公司", "smoke-fixture"]
  }), true);
  assert.equal(isValidSmokeFixtureUpdate(fixture, { sourceIds: ["source_1"] }), false);
  assert.equal(isValidSmokeFixtureUpdate(fixture, { tags: ["公司"] }), false);
  assert.equal(isValidSmokeFixtureUpdate(fixture, null), false);
  assert.equal(isValidSmokeFixtureUpdate(fixture, "summary"), false);
  assert.equal(isValidSmokeFixtureUpdate(fixture, []), false);
  assert.equal(isValidSmokeFixtureUpdate(fixture, {}), false);
});
