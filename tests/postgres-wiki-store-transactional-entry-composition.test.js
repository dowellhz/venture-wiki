"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("Postgres composition injects durable publication effects into the Entry commit boundary", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../storage/postgres/postgres-wiki-store.js"),
    "utf8"
  );
  const match = source.match(/const entryCommitStore = createPostgresEntryCommitStore\(\{([\s\S]*?)\n  \}\);/);

  assert.ok(match, "Entry commit composition must remain explicit");
  assert.match(match[1], /appendOutboxEventWithClient/);
  assert.match(match[1], /appendQualityDecisionWithClient/);
  assert.match(match[1], /appendAuditEventWithClient/);
  assert.match(match[1], /recordEntryVersionWithClient/);
});
