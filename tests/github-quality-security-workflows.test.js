"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

function read(relativePath) {
  return fs.readFileSync(path.join(__dirname, "..", relativePath), "utf8");
}

test("GitHub quality gate runs the complete deterministic check and production audit on pull requests", () => {
  const workflow = read(".github/workflows/quality-gate.yml");

  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /push:[\s\S]*branches: \[main\]/);
  assert.match(workflow, /permissions:[\s\S]*contents: read/);
  assert.match(workflow, /cancel-in-progress: true/);
  assert.match(workflow, /run: npm run check/);
  assert.match(workflow, /run: npm run security:audit/);
  assert.doesNotMatch(workflow, /continue-on-error: true/);
});

test("GitHub security automation covers code, dependency diffs and scheduled updates", () => {
  const codeql = read(".github/workflows/codeql.yml");
  const dependencyReview = read(".github/workflows/dependency-review.yml");
  const dependabot = read(".github/dependabot.yml");

  assert.match(codeql, /github\/codeql-action\/init@v4/);
  assert.match(codeql, /queries: security-extended/);
  assert.match(codeql, /security-events: write/);
  assert.match(codeql, /github\.event\.repository\.private == false/);
  assert.match(codeql, /vars\.ENABLE_GITHUB_ADVANCED_SECURITY == 'true'/);
  assert.match(dependencyReview, /actions\/dependency-review-action@v5/);
  assert.match(dependencyReview, /fail-on-severity: high/);
  assert.match(dependencyReview, /github\.event\.repository\.private == false/);
  assert.match(dependencyReview, /vars\.ENABLE_GITHUB_ADVANCED_SECURITY == 'true'/);
  assert.doesNotMatch(codeql, /continue-on-error: true/);
  assert.doesNotMatch(dependencyReview, /continue-on-error: true/);
  assert.match(dependabot, /package-ecosystem: npm/);
  assert.match(dependabot, /package-ecosystem: github-actions/);
  assert.match(dependabot, /open-pull-requests-limit:/);
});

test("external nightly smoke preserves the matrix failure through report capture", () => {
  const workflow = read(".github/workflows/external-nightly-smoke.yml");

  assert.match(workflow, /set -o pipefail/);
  assert.match(workflow, /smoke-suite-matrix\.mjs --profile nightly --run --json \| tee external-nightly-smoke\.log/);
  assert.doesNotMatch(workflow, /continue-on-error: true/);
});

test("public PRs validate distributable files and isolated database contracts without live secrets", () => {
  const quality = read(".github/workflows/quality-gate.yml");
  const database = read(".github/workflows/postgres-migrations.yml");
  const nightly = read(".github/workflows/external-nightly-smoke.yml");
  assert.match(quality, /npm run check:public/);
  assert.match(quality, /git diff --exit-code/);
  assert.match(database, /npm run test:postgres:all/);
  assert.match(database, /POSTGRES_COMMAND_TEST_REQUIRED: "1"/);
  assert.doesNotMatch(quality + database, /secrets\./);
  assert.match(nightly, /if: github\.event\.repository\.private == true && vars\.ENABLE_EXTERNAL_NIGHTLY == 'true'/);
});
