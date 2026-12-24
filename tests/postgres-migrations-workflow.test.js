"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const workflow = fs.readFileSync(
  path.join(__dirname, "..", ".github", "workflows", "postgres-migrations.yml"),
  "utf8"
);

test("PostgreSQL migration CI runs only for migration-sensitive pull requests", () => {
  const triggerBlock = workflow.slice(workflow.indexOf("on:"), workflow.indexOf("permissions:"));

  assert.match(triggerBlock, /pull_request:\s+paths:/);
  assert.match(triggerBlock, /sql\/\*\*/);
  assert.match(triggerBlock, /storage\/postgres\/\*\*/);
  assert.match(triggerBlock, /package-lock\.json/);
  assert.doesNotMatch(triggerBlock, /push:/);
});
