"use strict";

const { constants, accessSync } = require("node:fs");
const path = require("node:path");

function resolvePythonExecutable({
  configuredPaths = [],
  fallback = "python3",
  rootDir = process.cwd(),
  canExecute = defaultCanExecute
} = {}) {
  const candidates = [
    ...configuredPaths,
    path.join(rootDir, ".venv", "bin", "python"),
    fallback
  ];
  for (const value of candidates) {
    const candidate = String(value || "").trim();
    if (!candidate) continue;
    if (!looksLikeFilePath(candidate)) return candidate;
    const resolved = path.isAbsolute(candidate) ? candidate : path.resolve(rootDir, candidate);
    if (canExecute(resolved)) return resolved;
  }
  return fallback;
}

function defaultCanExecute(filePath) {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function looksLikeFilePath(value) {
  return path.isAbsolute(value) || value.includes("/") || value.includes("\\");
}

module.exports = {
  resolvePythonExecutable
};
