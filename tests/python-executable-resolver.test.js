"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  resolvePythonExecutable
} = require("../shared/python-executable-resolver.js");

test("Python resolver skips foreign absolute paths and uses the local runtime", () => {
  const executable = new Set(["/srv/wiki/.venv/bin/python"]);
  const resolved = resolvePythonExecutable({
    configuredPaths: ["/Users/example/wiki/.venv/bin/python"],
    rootDir: "/srv/wiki",
    canExecute: (value) => executable.has(value)
  });
  assert.equal(resolved, "/srv/wiki/.venv/bin/python");
});

test("Python resolver preserves executable config and command fallbacks", () => {
  assert.equal(resolvePythonExecutable({
    configuredPaths: ["/opt/docling/bin/python"],
    rootDir: "/srv/wiki",
    canExecute: (value) => value === "/opt/docling/bin/python"
  }), "/opt/docling/bin/python");
  assert.equal(resolvePythonExecutable({
    configuredPaths: ["/missing/python"],
    fallback: "python3",
    rootDir: "/srv/wiki",
    canExecute: () => false
  }), "python3");
  assert.equal(resolvePythonExecutable({
    configuredPaths: ["custom-python"],
    rootDir: "/srv/wiki",
    canExecute: () => false
  }), "custom-python");
});
