"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { inspectUnicodeContent } = require("../shared/unicode-content-integrity.js");
const {
  normalizedReportIntegrity
} = require("../report/industry-research-publication-policy.js");

test("unicode content integrity identifies replacement and unpaired surrogate characters", () => {
  const result = inspectUnicodeContent("通过订书肽来实��，另有未配对字符\uD800。");

  assert.equal(result.ok, false);
  assert.equal(result.replacementCharacterCount, 2);
  assert.equal(result.unpairedSurrogateCount, 1);
  assert.match(result.excerpts[0], /来实��/u);
});

test("unicode content integrity accepts complete Chinese and emoji text", () => {
  const result = inspectUnicodeContent("通过订书肽来实现，并支持完整 Unicode 🧬。");

  assert.deepEqual(result, {
    ok: true,
    replacementCharacterCount: 0,
    unpairedSurrogateCount: 0,
    excerpts: []
  });
});

test("industry report integrity deterministically blocks corrupted Unicode", () => {
  const result = normalizedReportIntegrity({
    available: true,
    complete: true,
    blocking: false,
    confidence: 0.92,
    findings: []
  }, "# 行业定义\n\n通过订书肽来实��。");

  assert.equal(result.blocking, true);
  assert.equal(result.complete, false);
  assert.equal(result.confidence, 1);
  assert.equal(result.findings[0].code, "corrupted_unicode");
  assert.equal(result.unicodeIntegrity.replacementCharacterCount, 2);
});
