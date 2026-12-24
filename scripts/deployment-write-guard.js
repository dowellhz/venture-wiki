"use strict";

const path = require("node:path");
const { readDeploymentInfo } = require("../server/deployment-info.js");
const { Result } = require("../shared/result.js");

function verifyDeploymentWriteTarget({
  rootDir,
  expectedCommit,
  readInfo = readDeploymentInfo
} = {}) {
  const expected = normalizeCommit(expectedCommit);
  if (!expected) {
    return Result.fail("--expected-commit must be the exact 40-character origin/main commit");
  }
  const deployment = readInfo(path.resolve(rootDir || "."));
  if (deployment.ref !== "main") {
    return Result.fail(`deployed ref must be main; received ${deployment.ref || "missing"}`);
  }
  if (deployment.commit !== expected) {
    return Result.fail(
      `deployed commit ${deployment.commit || "missing"} does not match expected origin/main ${expected}`
    );
  }
  return Result.ok({ deployment });
}

function normalizeCommit(value) {
  const commit = String(value || "").trim().toLowerCase();
  return /^[0-9a-f]{40}$/.test(commit) ? commit : "";
}

module.exports = {
  normalizeCommit,
  verifyDeploymentWriteTarget
};
