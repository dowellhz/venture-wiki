"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT_DIR = path.resolve(__dirname, "..");
const BASELINE = require("../docs/architecture/entry-write-callsite-baseline.json");
const IGNORED = new Set([".git", "node_modules", "tests", "vendor"]);
const ENTRY_WRITE_CALL = /\b(?:writeEntryRecord|commitEntryRecords|commitIngestResultState|commitApprovedDraftState)\s*\(/;
const ALLOWED_GUARDS = new Set([
  "identity-preflight",
  "identity-merge-command",
  "existing-entry-required",
  "non-entity-only",
  "not-applicable",
  "caller-command-required"
]);

test("Entry write call sites stay on an explicit non-growing baseline", () => {
  const actual = listFiles(ROOT_DIR)
    .filter((file) => /\.(?:js|mjs)$/.test(file))
    .filter((file) => ENTRY_WRITE_CALL.test(fs.readFileSync(file, "utf8")))
    .map(relative)
    .sort();
  const expected = Object.keys(BASELINE.entryWriteCallSites).sort();

  assert.deepEqual(actual, expected, "new Entry write call site needs intent, identity guard and exit plan");
});

test("every Entry write call site declares its creation guard and exit plan", () => {
  const invalid = Object.entries(BASELINE.entryWriteCallSites)
    .filter(([, value]) => (
      !value.intent
      || !ALLOWED_GUARDS.has(value.entityCreationGuard)
      || !value.exit
    ))
    .map(([file]) => file);
  assert.deepEqual(invalid, []);
});

function listFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (IGNORED.has(entry.name)) return [];
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(target) : [target];
  });
}

function relative(file) {
  return path.relative(ROOT_DIR, file).replaceAll(path.sep, "/");
}
