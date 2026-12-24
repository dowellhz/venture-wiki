"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT_DIR = path.resolve(__dirname, "..");
const BASELINE = require("../docs/architecture/service-boundary-write-owner-baseline.json");
const IGNORED = new Set([".git", "node_modules", "tests"]);

test("direct Entry and Draft SQL writers stay on the explicit owner baseline", () => {
  const actual = listFiles(ROOT_DIR)
    .filter((file) => /\.(?:js|mjs)$/.test(file))
    .filter((file) => hasEntryDraftMutation(fs.readFileSync(file, "utf8")))
    .map(relative)
    .sort();
  const expected = Object.keys(BASELINE.entryDraftSqlWriters).sort();

  assert.deepEqual(actual, expected, "new direct Entry/Draft SQL needs an owner and an exit plan");
});

test("every direct writer baseline row declares owner, migration state and exit", () => {
  const invalid = Object.entries(BASELINE.entryDraftSqlWriters)
    .filter(([, value]) => (
      !value.owner
      || !["owned", "adapting", "legacy"].includes(value.state)
      || !value.exit
    ))
    .map(([file]) => file);
  assert.deepEqual(invalid, []);
});

function hasEntryDraftMutation(source) {
  return /(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+wiki_(?:entries|drafts)\b/i.test(source);
}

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
