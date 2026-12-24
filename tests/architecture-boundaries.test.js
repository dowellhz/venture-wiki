const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..");
const baseline = require("./architecture-boundaries.baseline.json");
const sourceRoots = [
  "adapters", "ai", "auth", "browser-search", "company", "company-similarity",
  "connectors", "content-relation", "crawler", "document-loaders", "entry",
  "financing-trends", "industry-paper", "ingest", "ingest-pipeline",
  "legal-document", "normalizers", "person", "qa", "quality", "radar-company",
  "rag", "report", "repositories", "routes", "shared-ai", "shared-company",
  "text", "us-company", "weekly-financing"
];
const stateFallbackCallPattern = /\b(readState|writeState)\s*(?:\?\.)?\s*\(/g;

test("tracked source files cannot add or grow large-file debt", () => {
  const maxLines = Number(baseline.maxSourceLines || 500);
  const lineCounts = new Map(listTrackedSourceFiles()
    .filter((file) => !file.startsWith("vendor/"))
    .map((file) => [file, countLines(file)]));
  const largeFiles = Object.fromEntries([...lineCounts].filter(([, lines]) => lines > maxLines));

  for (const [file, lines] of Object.entries(largeFiles)) {
    assert.ok(file in baseline.largeFiles, `${file} has ${lines} lines; split it or add an explicit baseline entry with a cleanup plan`);
    assert.ok(lines <= baseline.largeFiles[file], `${file} grew from baseline ${baseline.largeFiles[file]} to ${lines} lines`);
  }
  for (const [file, allowedLines] of Object.entries(baseline.largeFiles)) {
    assert.ok(lineCounts.has(file), `${file} was removed; remove it from architecture-boundaries.baseline.json`);
    assert.ok(lineCounts.get(file) > maxLines, `${file} is now <=${maxLines} lines; remove its baseline entry`);
    assert.ok(Number.isInteger(allowedLines) && allowedLines > maxLines, `${file} has an invalid large-file baseline`);
  }
});

test("test files stay below the same 500 line hard limit", () => {
  const maxLines = Number(baseline.maxSourceLines || 500);
  const oversized = listTrackedSourceFiles()
    .filter((file) => file.startsWith("tests/"))
    .map((file) => [file, countLines(file)])
    .filter(([, lines]) => lines > maxLines);
  assert.deepEqual(oversized, [], "split tests by behavior and share fixture builders instead of growing test monoliths");
});

test("tracked source files over 450 lines stay on an explicit shrinking baseline", () => {
  const warningLines = Number(baseline.sourceWarningLines || 450);
  const lineCounts = new Map(listTrackedSourceFiles()
    .filter((file) => !/^(tests|vendor)\//.test(file))
    .map((file) => [file, countLines(file)]));
  const warningFiles = Object.fromEntries([...lineCounts].filter(([, lines]) => lines > warningLines));
  const expected = baseline.sourceFilesOver450 || {};

  for (const [file, lines] of Object.entries(warningFiles)) {
    assert.ok(file in expected, `${file} has ${lines} lines; add a split plan before accepting new source debt over ${warningLines} lines`);
    assert.ok(lines <= expected[file], `${file} grew from source warning baseline ${expected[file]} to ${lines} lines`);
  }
  for (const [file, allowedLines] of Object.entries(expected)) {
    assert.ok(lineCounts.has(file), `${file} was removed; remove it from sourceFilesOver450`);
    assert.ok(lineCounts.get(file) > warningLines, `${file} is now <=${warningLines} lines; remove it from sourceFilesOver450`);
    assert.ok(Number.isInteger(allowedLines) && allowedLines > warningLines, `${file} has an invalid source warning baseline`);
  }
});

test("frontend files over 300 lines stay on an explicit shrinking baseline", () => {
  const maxFrontendLines = 300;
  const lineCounts = new Map(listTrackedSourceFiles()
    .filter((file) => file.startsWith("frontend/"))
    .map((file) => [file, countLines(file)]));
  const largeFrontendFiles = Object.fromEntries([...lineCounts].filter(([, lines]) => lines > maxFrontendLines));
  const expected = baseline.frontendFilesOver300 || {};

  for (const [file, lines] of Object.entries(largeFrontendFiles)) {
    assert.ok(file in expected, `${file} has ${lines} lines; split it before adding new frontend debt over ${maxFrontendLines} lines`);
    assert.ok(lines <= expected[file], `${file} grew from frontend baseline ${expected[file]} to ${lines} lines`);
  }
  for (const [file, allowedLines] of Object.entries(expected)) {
    assert.ok(lineCounts.has(file), `${file} was removed; remove it from frontendFilesOver300`);
    assert.ok(lineCounts.get(file) > maxFrontendLines, `${file} is now <=${maxFrontendLines} lines; remove its frontendFilesOver300 entry`);
    assert.ok(Number.isInteger(allowedLines) && allowedLines > maxFrontendLines, `${file} has an invalid frontendFilesOver300 baseline`);
  }
});

test("business modules do not read process.env directly", () => {
  const violations = scanFiles(listBusinessFiles(), /\bprocess\.env\b/g);
  assert.deepEqual(violations, [], formatViolations(violations, "read env through shared/runtime-config.js or injected config"));
});

test("business model calls use the unified request executor", () => {
  const files = listBusinessFiles().filter((file) => file !== "ai/model-request-executor.js");
  const retryImports = scanFiles(files, /model-json-call-service\.js/g);
  const directStructuredRequests = files.filter((file) => {
    const source = read(file);
    return source.includes("fetchImpl(") && /response_format\s*:/u.test(source);
  });
  assert.deepEqual(retryImports, [], formatViolations(retryImports, "call models through ai/model-request-executor.js"));
  assert.deepEqual(directStructuredRequests, [], formatViolations(directStructuredRequests, "move model HTTP transport into ai/model-request-executor.js"));
});

test("state fallback access stays on explicit baseline", () => {
  const violations = uniqueFiles(scanStateFallbackCalls(listBusinessServiceFiles()));
  const expected = [...baseline.stateFallbackFiles].sort();
  assert.deepEqual(violations, expected, formatBaselineDiff(violations, expected, "move state access behind a store/repository boundary"));
});

test("state fallback guard detects direct, optional-chain, and aliased calls", () => {
  const source = [
    "readState()",
    "store.readState?.()",
    "writeState(nextState)",
    "store.writeState ?. (nextState)",
    "const { readState: loadSnapshot, writeState: saveSnapshot } = stateAccess;",
    "loadSnapshot()",
    "saveSnapshot(nextState)",
    "const reloadSnapshot = readState;",
    "reloadSnapshot()"
  ].join("\n");
  assert.equal(scanStateFallbackSource(source).length, 7);
});

test("state fallback baseline has an exit plan for every file", () => {
  const files = [...baseline.stateFallbackFiles].sort();
  const exitPlan = baseline.stateFallbackExitPlan || {};
  assert.deepEqual(Object.keys(exitPlan).sort(), files, "stateFallbackExitPlan must match stateFallbackFiles exactly");
  for (const file of files) {
    assert.match(exitPlan[file], /repositor|store|reader|service|Unit of Work|transaction|disaster|local mode/i, `${file} needs a concrete repository/store/read path or disaster/local-mode exit plan`);
  }
});

test("business modules do not create Postgres stores directly", () => {
  const violations = uniqueFiles(scanFiles(listBusinessFiles(), /\bcreatePostgres[A-Za-z0-9_]*Store\s*\(/g));
  const expected = [...baseline.postgresStoreFactoryFiles].sort();
  assert.deepEqual(violations, expected, formatBaselineDiff(violations, expected, "inject store dependencies from the startup/container layer"));
});

test("company similarity adapters share one query orchestration service", () => {
  const adapters = [
    "company-similarity/company-similarity-service.js",
    "company-similarity/us-company-similarity-service.js"
  ];
  for (const file of adapters) {
    const source = read(file);
    assert.match(source, /createCompanySimilarityQueryService/);
    assert.doesNotMatch(source, /\b(rankSimilarCompanies|assessCompanySimilarityData)\b/);
  }
});

test("architecture boundary guard is documented", () => {
  const doc = fs.readFileSync(path.join(repoRoot, "docs/architecture-boundary-guards.md"), "utf8");
  const storageDoc = fs.readFileSync(path.join(repoRoot, "docs/storage-fallback-boundaries.md"), "utf8");
  assert.match(doc, /architecture-boundaries\.baseline\.json/);
  assert.match(doc, /到期清理计划/);
  assert.match(doc, /不能扩大 baseline/);
  assert.match(storageDoc, /stateFallbackFiles/);
  assert.match(storageDoc, /stateFallbackExitPlan/);
  assert.match(storageDoc, /must not mutate the file snapshot/);
  assert.match(storageDoc, /Exit plan/);
});

function listBusinessFiles() {
  return listTrackedSourceFiles().filter((file) => sourceRoots.some((root) => file.startsWith(`${root}/`)));
}

function listBusinessServiceFiles() {
  return listBusinessFiles().filter((file) => !/(?:^|\/)[^/]*(?:store|repository)\.(?:js|mjs)$/.test(file));
}

function listTrackedSourceFiles() {
  return execFileSync("git", ["ls-files", "*.js", "*.mjs"], { cwd: repoRoot, encoding: "utf8" })
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((file) => fs.existsSync(path.join(repoRoot, file)));
}

function scanFiles(files, pattern) {
  const violations = [];
  for (const file of files) {
    const source = read(file);
    for (const match of source.matchAll(pattern)) {
      violations.push(`${file}:${lineAt(source, match.index)}`);
    }
  }
  return violations.sort();
}

function scanStateFallbackCalls(files) {
  const violations = [];
  for (const file of files) {
    const source = read(file);
    for (const match of scanStateFallbackSource(source)) {
      violations.push(`${file}:${lineAt(source, match.index)}`);
    }
  }
  return violations.sort();
}

function scanStateFallbackSource(source) {
  const matches = [...source.matchAll(stateFallbackCallPattern)];
  const aliases = new Set();
  const destructuredAliasPattern = /\b(?:readState|writeState)\s*:\s*([A-Za-z_$][\w$]*)\s*(?=[,}=])/g;
  const assignedAliasPattern = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:[A-Za-z_$][\w$]*\.)?(?:readState|writeState)\s*;?/g;
  for (const match of source.matchAll(destructuredAliasPattern)) aliases.add(match[1]);
  for (const match of source.matchAll(assignedAliasPattern)) aliases.add(match[1]);
  for (const alias of aliases) {
    const aliasCallPattern = new RegExp(`\\b${escapeRegExp(alias)}\\s*(?:\\?\\.)?\\s*\\(`, "g");
    matches.push(...source.matchAll(aliasCallPattern));
  }
  return matches.sort((left, right) => left.index - right.index);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function uniqueFiles(violations) {
  return [...new Set(violations.map((item) => item.replace(/:\d+$/, "")))].sort();
}

function countLines(file) {
  return read(file).trimEnd().split(/\r?\n/).length;
}

function read(file) {
  return fs.readFileSync(path.join(repoRoot, file), "utf8");
}

function lineAt(source, index) {
  return source.slice(0, index).split(/\r?\n/).length;
}

function formatViolations(violations, suggestion) {
  return `\n${violations.join("\n")}\n${suggestion}`;
}

function formatBaselineDiff(actual, expected, suggestion) {
  return [
    "",
    `actual: ${JSON.stringify(actual, null, 2)}`,
    `expected baseline: ${JSON.stringify(expected, null, 2)}`,
    suggestion
  ].join("\n");
}
