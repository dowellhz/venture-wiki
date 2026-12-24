const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeApplyResult,
  summarizeAppliedExecutions
} = require("../quality/wiki-lint-remediation-contract.js");

test("remediation contract normalizes apply result effects", () => {
  const result = normalizeApplyResult({
    ok: true,
    changed: true,
    bytesWritten: "42",
    effects: [{
      path: "sections.官网",
      storagePath: "companyIntroData.basicInfo.官网 / 产品链接",
      op: "set",
      before: " ".repeat(2),
      after: "https://example.com",
      patchValue: "https://example.com",
      sourceRefs: ["src1", "src2"],
      mirrors: ["companyIntro"],
      changed: true
    }]
  });

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(result.bytesWritten, 42);
  assert.deepEqual(result.effects[0], {
    path: "sections.官网",
    storagePath: "companyIntroData.basicInfo.官网 / 产品链接",
    op: "set",
    before: "",
    after: "https://example.com",
    patchValue: "https://example.com",
    changed: true,
    sourceRefs: ["src1", "src2"],
    mirrors: ["companyIntro"]
  });
});

test("remediation contract summarizes applied executions with storage paths", () => {
  const summary = summarizeAppliedExecutions([{
    id: "exec1",
    findingId: "finding1",
    targetId: "entry1",
    targetField: "sections.官网",
    stage: "applied",
    status: "succeeded",
    effects: [{
      path: "sections.官网",
      storagePath: "companyIntroData.basicInfo.官网 / 产品链接",
      before: "",
      after: "https://example.com",
      changed: true
    }]
  }, {
    id: "exec2",
    stage: "queued",
    status: "succeeded",
    effects: [{ path: "summary", after: "不应进入摘要" }]
  }]);

  assert.deepEqual(summary, [{
    executionId: "exec1",
    findingId: "finding1",
    targetId: "entry1",
    targetField: "sections.官网",
    path: "sections.官网",
    storagePath: "companyIntroData.basicInfo.官网 / 产品链接",
    before: "",
    after: "https://example.com",
    changed: true
  }]);
});
