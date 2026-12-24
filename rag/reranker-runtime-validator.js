"use strict";

const fs = require("node:fs");
const path = require("node:path");

function validateRerankerRuntime({
  python,
  runner,
  searchPath = "",
  access = fs.accessSync
} = {}) {
  const pythonCommand = String(python || "").trim();
  const runnerPath = String(runner || "").trim();
  if (!pythonCommand) return unavailable("reranker Python executable is not configured");
  if (!runnerPath) return unavailable("reranker runner is not configured");

  const pythonCandidates = isPathCommand(pythonCommand)
    ? [pythonCommand]
    : String(searchPath || "").split(path.delimiter).filter(Boolean).map((directory) => path.join(directory, pythonCommand));
  if (!pythonCandidates.some((candidate) => !checkAccess(access, candidate, fs.constants.X_OK))) {
    return unavailable(`reranker Python executable is unavailable: ${pythonCommand}`);
  }

  const runnerFailure = checkAccess(access, runnerPath, fs.constants.R_OK);
  if (runnerFailure) return unavailable(`reranker runner is unavailable: ${runnerPath}`);
  return { ok: true, reason: "" };
}

function isPathCommand(value) {
  return path.isAbsolute(value) || value.includes("/") || value.includes("\\");
}

function checkAccess(access, target, mode) {
  try {
    access(target, mode);
    return false;
  } catch {
    return true;
  }
}

function unavailable(reason) {
  return { ok: false, reason };
}

module.exports = {
  validateRerankerRuntime
};
