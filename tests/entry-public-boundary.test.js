"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const entryPublic = require("../entry/public.js");
const ingestPublic = require("../ingest/public.js");
const ROOT = path.resolve(__dirname, "..");

test("Entry public boundary exposes stable domain policies and worker contracts", () => {
  for (const name of [
    "createEntryCompanySummaryGuard",
    "enforceApprovedIngestEntries",
    "isEntryRegenerationJob",
    "resolveAutoApprovalQualityProfile",
    "runEntryRegenerationJob",
    "runEntrySearchIndexJob",
    "runSourceVectorCleanupJob"
  ]) {
    assert.equal(typeof entryPublic[name], "function", name);
  }
  assert.equal(entryPublic.ENTRY_REGENERATION_JOB_TYPE, "entry-regenerate");
  assert.equal(entryPublic.ENTRY_SEARCH_INDEX_JOB_TYPE, "entry-search-index");
  assert.equal(entryPublic.SOURCE_VECTOR_CLEANUP_JOB_TYPE, "source-vector-cleanup");
});

test("Ingest imports Entry only through its public boundary", () => {
  const violations = [];
  for (const relativePath of listFiles(path.join(ROOT, "ingest"))) {
    const source = fs.readFileSync(path.join(ROOT, relativePath), "utf8");
    for (const match of source.matchAll(/require\(["']\.\.\/entry\/([^"']+)["']\)/g)) {
      if (match[1] !== "public.js") violations.push(`${relativePath}: ${match[1]}`);
    }
  }
  assert.deepEqual(violations, []);
});

test("Entry does not import Content Generation implementations", () => {
  const violations = [];
  for (const relativePath of listFiles(path.join(ROOT, "entry"))) {
    const source = fs.readFileSync(path.join(ROOT, relativePath), "utf8");
    for (const match of source.matchAll(/require\(["']([^"']+)["']\)/g)) {
      if (!match[1].startsWith(".")) continue;
      const resolved = path.relative(ROOT, path.resolve(ROOT, path.dirname(relativePath), match[1]));
      if (resolved.startsWith("ingest/") || resolved.startsWith("ingest-pipeline/")) {
        violations.push(`${relativePath}: ${resolved}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("Content Generation public boundary exposes regeneration source hydration", () => {
  assert.equal(typeof ingestPublic.createEntryRegenerationSourceHydrationService, "function");
  for (const relativePath of [
    "server/server-application-services.js",
    "scripts/ingest-worker-service-composition.js"
  ]) {
    const source = fs.readFileSync(path.join(ROOT, relativePath), "utf8");
    assert.match(source, /regenerationSourceHydrationService:\s*createEntryRegenerationSourceHydrationService/);
  }
});

function listFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(absolute));
    else if (/\.(?:js|mjs|cjs)$/.test(entry.name)) files.push(path.relative(ROOT, absolute));
  }
  return files;
}
