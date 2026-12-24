"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const quality = require("../quality/public.js");

test("Quality public boundary exposes revision-bound decision and draft contracts", () => {
  for (const name of [
    "computeDraftQuality",
    "createCompanyAuditInput",
    "createDraftNormalizationService",
    "createQualityDecision",
    "verifyQualityDecisionRevision"
  ]) assert.equal(typeof quality[name], "function", `${name} must be public`);
});

test("Quality does not import Entry or Company internals", () => {
  const violations = sourceFiles("quality").flatMap((file) => {
    const source = fs.readFileSync(file, "utf8");
    const relative = path.relative(ROOT, file);
    const companyInternal = /require\(["']\.\.\/company\/(?!public\.js)/.test(source);
    const entryImport = /require\(["']\.\.\/entry\//.test(source);
    return companyInternal || entryImport ? [relative] : [];
  });
  assert.deepEqual(violations, []);
});

test("Entry consumes Quality only through its public boundary", () => {
  const violations = sourceFiles("entry").flatMap((file) => {
    const source = fs.readFileSync(file, "utf8");
    return /require\(["']\.\.\/quality\/(?!public\.js)/.test(source)
      ? [path.relative(ROOT, file)]
      : [];
  });
  assert.deepEqual(violations, []);
});

test("Company has no dependency on Quality", () => {
  const violations = sourceFiles("company").flatMap((file) => {
    const source = fs.readFileSync(file, "utf8");
    return /require\(["']\.\.\/\.\.\/quality\//.test(source)
      ? [path.relative(ROOT, file)]
      : [];
  });
  assert.deepEqual(violations, []);
});

function sourceFiles(directory) {
  const files = [];
  walk(path.join(ROOT, directory), files);
  return files;
}

function walk(directory, files) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(target, files);
    else if (entry.isFile() && entry.name.endsWith(".js")) files.push(target);
  }
}
