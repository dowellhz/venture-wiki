"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { readDeploymentInfo } = require("../server/deployment-info.js");

test("deployment info reads normalized remote deployment metadata", () => {
  const info = readDeploymentInfo("/app", {
    readFileSync: (file, encoding) => {
      assert.equal(file, "/app/.deployment-version.json");
      assert.equal(encoding, "utf8");
      return JSON.stringify({
        commit: " abc123 ",
        ref: " main ",
        deployedAt: " 2026-07-13T00:00:00.000Z ",
        runtimeUnits: { "wiki-api": { contractVersion: " 1 ", capabilityVersion: " 2 " } }
      });
    }
  });
  assert.deepEqual(info, {
    commit: "abc123",
    ref: "main",
    deployedAt: "2026-07-13T00:00:00.000Z",
    runtimeUnits: { "wiki-api": { contractVersion: "1", capabilityVersion: "2" } }
  });
});

test("deployment info tolerates missing and malformed metadata", () => {
  assert.deepEqual(readDeploymentInfo(""), {});
  assert.deepEqual(readDeploymentInfo("/app", { readFileSync: () => "invalid" }), {});
});

test("deployment info prefers the activated runtime identity before finalization", () => {
  const info = readDeploymentInfo("/app", {
    readFileSync: () => JSON.stringify({ commit: "b".repeat(40), ref: "main" }),
    runtimeIdentity: { commit: "a".repeat(40), ref: "main" }
  });
  assert.equal(info.commit, "a".repeat(40));
  assert.equal(info.ref, "main");
});

test("deployment info exposes runtime identity when version metadata is not finalized yet", () => {
  const info = readDeploymentInfo("/app", {
    readFileSync: () => { throw Object.assign(new Error("missing"), { code: "ENOENT" }); },
    runtimeIdentity: { commit: "a".repeat(40), ref: "main" }
  });
  assert.deepEqual(info, {
    commit: "a".repeat(40),
    ref: "main",
    deployedAt: "",
    runtimeUnits: {}
  });
});
