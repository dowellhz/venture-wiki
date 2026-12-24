const assert = require("node:assert/strict");
const { readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const {
  evaluateContentQualityCase,
  evaluateQualityTransition,
  extractCnyAmounts,
  hasCompressedMarkdownTable,
  parseMarkdownTables
} = require("../quality/content-quality-case-runner.js");

const FIXTURE_DIR = join(__dirname, "fixtures", "quality-cases");

function loadQualityCases() {
  return readdirSync(FIXTURE_DIR)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => JSON.parse(readFileSync(join(FIXTURE_DIR, file), "utf8")));
}

test("content quality cases catch known bad outputs and accept fixed outputs", () => {
  for (const qualityCase of loadQualityCases()) {
    const bad = evaluateContentQualityCase(qualityCase, qualityCase.badEntry);
    const fixed = evaluateContentQualityCase(qualityCase, qualityCase.fixedEntry);
    assert.equal(bad.passed, false, `${qualityCase.id} bad entry should fail`);
    assert.equal(fixed.passed, true, `${qualityCase.id} fixed entry should pass`);
    const failedIds = new Set(bad.failures.map((failure) => failure.id));
    for (const expectedId of qualityCase.expectedBadFailureIds || []) {
      assert.equal(failedIds.has(expectedId), true, `${qualityCase.id} should fail ${expectedId}`);
    }
  }
});

test("content quality transition reports improvement from bad to fixed entry", () => {
  for (const qualityCase of loadQualityCases()) {
    const transition = evaluateQualityTransition(qualityCase, qualityCase.badEntry, qualityCase.fixedEntry);
    assert.equal(transition.improved, true, `${qualityCase.id} should improve`);
    assert.equal(transition.passed, true, `${qualityCase.id} fixed entry should pass`);
    assert.ok(transition.after.score > transition.before.score, `${qualityCase.id} score should increase`);
  }
});

test("content quality helpers parse CNY amounts and compressed tables", () => {
  assert.deepEqual(extractCnyAmounts("约人民币1.8亿元，另有500万元"), [180000000, 5000000]);
  assert.deepEqual(extractCnyAmounts("34亿韩元"), []);
  assert.equal(hasCompressedMarkdownTable("| 时间 | 轮次 | | --- | --- | | A | B |"), true);
  const tables = parseMarkdownTables("| 时间 | 轮次 |\n| --- | --- |\n| 2026年 | A轮 |");
  assert.equal(tables.length, 1);
  assert.equal(tables[0].rows[0].columns.length, 2);
});
