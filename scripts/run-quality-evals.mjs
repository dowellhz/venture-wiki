import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { evaluateQualityTransition } = require("../quality/content-quality-case-runner.js");

const ROOT = resolve(new URL("..", import.meta.url).pathname);
const DEFAULT_FIXTURE_DIR = join(ROOT, "tests", "fixtures", "quality-cases");

const args = new Set(process.argv.slice(2));
const fixtureDir = readArgValue("--fixtures") || DEFAULT_FIXTURE_DIR;
const cases = loadCases(fixtureDir);
const results = cases.map((qualityCase) => evaluateQualityTransition(qualityCase, qualityCase.badEntry || {}, qualityCase.fixedEntry || {}));

if (args.has("--json")) {
  process.stdout.write(`${JSON.stringify({ ok: results.every((item) => item.passed), results }, null, 2)}\n`);
} else {
  process.stdout.write(renderTextReport(results));
}

if (!results.every((item) => item.passed)) process.exitCode = 1;

function loadCases(dir) {
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => JSON.parse(readFileSync(join(dir, file), "utf8")));
}

function renderTextReport(items = []) {
  const lines = ["Content Quality Eval Report", "===========================", ""];
  for (const item of items) {
    lines.push(`${item.passed ? "PASS" : "FAIL"} ${item.caseId}`);
    lines.push(`  before: ${formatScore(item.before.score)} (${item.before.failedCount}/${item.before.total} failed)`);
    lines.push(`  after:  ${formatScore(item.after.score)} (${item.after.failedCount}/${item.after.total} failed)`);
    for (const failure of item.after.failures || []) lines.push(`  - ${failure.id}: ${failure.reason}`);
  }
  lines.push("", `Summary: ${items.filter((item) => item.passed).length}/${items.length} cases passed`);
  return `${lines.join("\n")}\n`;
}

function formatScore(value) {
  return `${Math.round((Number(value) || 0) * 100)}%`;
}

function readArgValue(name) {
  const index = process.argv.indexOf(name);
  if (index < 0) return "";
  return process.argv[index + 1] || "";
}
