const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..");
const ignoredDirs = new Set([".git", "data", "docs", "node_modules", "scripts", "tests"]);

test("service decorator infrastructure exists", () => {
  const source = fs.readFileSync(path.join(repoRoot, "shared/service-decorators.js"), "utf8");

  assert.match(source, /function withAudit\(/);
  assert.match(source, /function createAuditedService\(/);
  assert.match(source, /function createAuditRecorder\(/);
  assert.match(source, /status/);
  assert.match(source, /durationMs/);
});

test("non-test direct appendAuditEvent calls stay below audit decorator threshold", () => {
  const matches = [];
  for (const file of listSourceFiles(repoRoot)) {
    const source = fs.readFileSync(file, "utf8");
    for (const match of source.matchAll(/appendAuditEvent\(/g)) {
      matches.push({ file: path.relative(repoRoot, file), index: match.index });
    }
  }

  assert.ok(
    matches.length <= 100,
    `expected <=100 direct appendAuditEvent calls outside tests/docs/scripts, found ${matches.length}`
  );
});

test("high-volume services use audit recorder instead of direct appendAuditEvent calls", () => {
  const migratedFiles = [
    "connectors/feishu-connector.js",
    "ingest/ingest-service-runtime.js",
    "crawler/crawler-service.js",
    "company/ai/company-material-analysis-service.js",
    "ai/markdown-entry-ai-service.js",
    "us-company/ai/radar-candidate-normalizer-service.js",
    "company/ai/company-ceo-name-extraction-service.js",
    "us-company/profile-ai-service.js",
    "us-company/admin-service.js",
    "qa/qa-service.js",
    "storage/postgres/postgres-backed-state-access.js"
  ];

  for (const file of migratedFiles) {
    const source = fs.readFileSync(path.join(repoRoot, file), "utf8");
    assert.match(source, /createAuditRecorder/);
    assert.doesNotMatch(source, /appendAuditEvent\(/);
  }
});

function listSourceFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (ignoredDirs.has(entry.name)) continue;
      files.push(...listSourceFiles(path.join(dir, entry.name)));
      continue;
    }
    if (entry.isFile() && /\.(js|mjs)$/.test(entry.name)) {
      files.push(path.join(dir, entry.name));
    }
  }
  return files;
}
