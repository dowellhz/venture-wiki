"use strict";

const fs = require("node:fs");
const path = require("node:path");

function readDeploymentInfo(rootDir = "", {
  readFileSync = fs.readFileSync,
  runtimeIdentity = {}
} = {}) {
  if (!rootDir) return {};
  try {
    const payload = JSON.parse(readFileSync(path.join(rootDir, ".deployment-version.json"), "utf8"));
    return {
      commit: clean(runtimeIdentity.commit) || clean(payload.commit),
      ref: clean(runtimeIdentity.ref) || clean(payload.ref),
      deployedAt: clean(payload.deployedAt),
      runtimeUnits: normalizeRuntimeUnits(payload.runtimeUnits)
    };
  } catch {
    const commit = clean(runtimeIdentity.commit);
    const ref = clean(runtimeIdentity.ref);
    return commit || ref ? { commit, ref, deployedAt: "", runtimeUnits: {} } : {};
  }
}

function normalizeRuntimeUnits(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.freeze(Object.fromEntries(Object.entries(value).flatMap(([name, versions]) => {
    const contractVersion = clean(versions?.contractVersion);
    const capabilityVersion = clean(versions?.capabilityVersion);
    if (!name || !contractVersion || !capabilityVersion) return [];
    return [[name, Object.freeze({ contractVersion, capabilityVersion })]];
  })));
}

function clean(value = "") {
  return String(value || "").trim();
}

module.exports = { readDeploymentInfo };
