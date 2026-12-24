const assert = require("node:assert/strict");
const test = require("node:test");

test("test governance audit analyzes file size, titles and fixture hints", async () => {
  const {
    analyzeTestFile,
    buildAuditResult
  } = await import("../scripts/test-governance-audit.mjs");
  const first = analyzeTestFile("tests/alpha-store.test.js", `
    const test = require("node:test");
    const entry = { id: "entry1" };
    const source = { id: "src1" };
    const draft = { id: "draft1" };
    test("shared behavior", () => {});
    test("unique behavior", () => {});
  `, { maxLines: 4, maxTests: 1 });
  const second = analyzeTestFile("tests/beta.test.js", `
    const test = require("node:test");
    test("shared behavior", () => {});
  `, { maxLines: 20, maxTests: 10 });

  const result = buildAuditResult([first, second], { maxLines: 4, maxTests: 1, top: 5 });

  assert.equal(first.profile, "contract");
  assert.equal(result.ok, false);
  assert.equal(result.overBudgetFiles[0].file, "tests/alpha-store.test.js");
  assert.equal(result.duplicateTitles[0].title, "shared behavior");
  assert.ok(result.backlog.some((item) => item.kind === "dedupe-test-title"));
  assert.equal(first.repeatedObjectShapes, 0);
});

test("test governance audit parses cli defaults", async () => {
  const { parseArgs } = await import("../scripts/test-governance-audit.mjs");

  const options = parseArgs(["--dir", "tests", "--max-lines", "300", "--max-tests", "12", "--top", "7", "--json", "--fail"], {});

  assert.equal(options.testsDir.endsWith("tests"), true);
  assert.equal(options.maxLines, 300);
  assert.equal(options.maxTests, 12);
  assert.equal(options.top, 7);
  assert.equal(options.json, true);
  assert.equal(options.fail, true);
});

test("test governance audit only recommends fixtures for repeated large object shapes", async () => {
  const { analyzeTestFile, buildAuditResult } = await import("../scripts/test-governance-audit.mjs");
  const repeated = Array.from({ length: 5 }, (_, index) => `
    const fixture${index} = { id: "${index}", title: "T", status: "ready", sourceIds: [], sections: {}, data: {}, createdAt: "now", updatedAt: "now" };
  `).join("\n");
  const record = analyzeTestFile("tests/repeated.test.js", repeated, { maxLines: 100, maxTests: 25 });
  const result = buildAuditResult([record], { maxLines: 100, maxTests: 25, top: 5 });

  assert.equal(record.repeatedObjectShapes, 5);
  assert.equal(result.fixtureCandidates.length, 1);
});
