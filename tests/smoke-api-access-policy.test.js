"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createSmokeApiAccessPolicy } = require("../auth/smoke-api-access-policy.js");

test("smoke API policy allows reads and the narrow fixture journey", () => {
  const policy = createSmokeApiAccessPolicy();
  const smoke = { username: "smoke-e2e", role: "smoke" };

  assert.equal(policy.authorize({ user: smoke, method: "GET", pathname: "/api/state/core" }).ok, true);
  assert.equal(policy.authorize({ user: smoke, method: "HEAD", pathname: "/api/state/core" }).ok, true);
  assert.equal(policy.authorize({ user: smoke, method: "OPTIONS", pathname: "/api/state/core" }).ok, true);
  assert.equal(policy.authorize({ user: { role: " SMOKE " }, method: "", pathname: "" }).ok, true);
  assert.equal(policy.authorize({ user: smoke, method: "POST", pathname: "/api/ask" }).ok, true);
  assert.equal(policy.authorize({ user: smoke, method: "POST", pathname: "/api/entries/create" }).ok, true);
  assert.equal(policy.authorize({ user: smoke, method: "POST", pathname: "/api/entries/update" }).ok, true);
  assert.equal(policy.authorize({ user: smoke, method: "POST", pathname: "/api/entries/delete" }).ok, true);
});

test("smoke API policy denies all non-allowlisted writes", () => {
  const policy = createSmokeApiAccessPolicy();
  const result = policy.authorize({
    user: { username: "smoke-e2e", role: "smoke" },
    method: "POST",
    pathname: "/api/wiki-lint/apply"
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, 403);
  assert.equal(result.code, "SMOKE_WRITE_ROUTE_DENIED");
});

test("smoke API policy does not replace ordinary role permissions", () => {
  const policy = createSmokeApiAccessPolicy();
  assert.equal(policy.authorize({
    user: { username: "admin", role: "admin" },
    method: "POST",
    pathname: "/api/wiki-lint/apply"
  }).ok, true);
  assert.equal(policy.authorize().ok, true);
});
