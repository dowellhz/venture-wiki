"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  verifyContentRelationWriteTarget
} = require("../scripts/content-relation-operation-guard.js");

test("content relation write guard requires an exact deployed main commit", () => {
  const expectedCommit = "a".repeat(40);
  const ready = verifyContentRelationWriteTarget({
    rootDir: "/srv/enterprise-wiki",
    expectedCommit,
    readInfo: () => ({ ref: "main", commit: expectedCommit })
  });
  const wrongRef = verifyContentRelationWriteTarget({
    rootDir: "/srv/enterprise-wiki",
    expectedCommit,
    readInfo: () => ({ ref: "agent/content-relations", commit: expectedCommit })
  });
  const wrongCommit = verifyContentRelationWriteTarget({
    rootDir: "/srv/enterprise-wiki",
    expectedCommit,
    readInfo: () => ({ ref: "main", commit: "b".repeat(40) })
  });

  assert.equal(ready.ok, true);
  assert.match(wrongRef.error, /ref must be main/);
  assert.match(wrongCommit.error, /does not match expected origin\/main/);
});

test("content relation write guard rejects missing or abbreviated commit input", () => {
  const result = verifyContentRelationWriteTarget({
    expectedCommit: "abc123",
    readInfo: () => ({ ref: "main", commit: "abc123" })
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /40-character/);
});

test("content relation write guard uses the deployment file reader by default", () => {
  const result = verifyContentRelationWriteTarget({
    rootDir: "/path/that/does/not/contain/a/deployment",
    expectedCommit: "a".repeat(40)
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /deployed ref must be main/);
});

test("content relation audit and dry-run scripts do not mutate schema", () => {
  const rootDir = path.join(__dirname, "..");
  const scripts = [
    "scripts/backfill-content-relations.js",
    "scripts/audit-content-relation-migration.js"
  ].map((file) => fs.readFileSync(path.join(rootDir, file), "utf8"));

  for (const source of scripts) assert.doesNotMatch(source, /\.ensureSchema\s*\(/);
});
