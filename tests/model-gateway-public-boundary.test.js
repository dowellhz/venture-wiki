"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const aiPublic = require("../ai/public.js");
const companyPublic = require("../company/public.js");
const usCompanyPublic = require("../us-company/public.js");
const ROOT = path.resolve(__dirname, "..");

test("Model Gateway public boundary exposes request, checkpoint, budget and parsing capabilities", () => {
  for (const name of [
    "createHistoricalModelBudgetCheckpoint",
    "createModelCallBudgetService",
    "createModelResultCheckpoint",
    "executeCompanyModelRequest",
    "executeModelRequest",
    "parseJsonObject",
    "resolveModelRequestUrl"
  ]) {
    assert.equal(typeof aiPublic[name], "function", name);
  }
  assert.equal(typeof aiPublic.modelLanguageService.detectLanguageProfile, "function");
});

test("company domains expose their own model-analysis capability factories", () => {
  assert.equal(typeof companyPublic.createCompanyModelAnalysisCapabilities, "function");
  assert.equal(typeof usCompanyPublic.createUsCompanyModelAnalysisCapabilities, "function");
});

test("AI does not import Company or US Company implementations", () => {
  assert.deepEqual(findImportsInto(["ai"], ["company", "us-company"]), []);
});

test("Company and US Company use AI only through its public boundary", () => {
  const violations = findImportsInto(["company", "us-company"], ["ai"])
    .filter((item) => item.target !== "ai/public.js");
  assert.deepEqual(violations, []);
});

function findImportsInto(sourceRoots, targetRoots) {
  const matches = [];
  for (const sourceRoot of sourceRoots) {
    for (const relativePath of listFiles(path.join(ROOT, sourceRoot))) {
      const source = fs.readFileSync(path.join(ROOT, relativePath), "utf8");
      for (const match of source.matchAll(/require\(["']([^"']+)["']\)/g)) {
        if (!match[1].startsWith(".")) continue;
        const resolved = path.relative(ROOT, path.resolve(ROOT, path.dirname(relativePath), match[1]));
        if (targetRoots.some((root) => resolved.startsWith(`${root}/`))) {
          matches.push({ source: relativePath, target: resolved });
        }
      }
    }
  }
  return matches;
}

function listFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(absolute));
    else if (/\.(?:js|mjs|cjs)$/.test(entry.name)) files.push(path.relative(ROOT, absolute));
  }
  return files;
}

test("model execution and full AI entrypoints share the same request and persistence implementation", () => {
  const execution = require("../ai/model-execution-public.js");
  for (const [name, capability] of Object.entries(execution)) {
    assert.equal(typeof capability, "function", name);
    assert.equal(aiPublic[name], capability, name);
  }
  for (const name of ["createModelTextGenerationService", "createOdrSearchService",
    "defaultProgressMessage", "inspectOpenDeepResearchTransportError", "isRetryableOpenDeepResearchTransportError"]) {
    assert.equal(typeof aiPublic[name], "function", name);
  }
  assert.equal(aiPublic.isRetryableOpenDeepResearchTransportError({ status: 503 }), true);
  assert.equal(aiPublic.isRetryableOpenDeepResearchTransportError({ status: 400 }), false);
});
