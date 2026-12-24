"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildEntryRemediationOutcome
} = require("../entry/entry-remediation-outcome-service.js");

const duplicateText = "公司提供薄膜铌酸锂调制器芯片、光子集成器件及面向高速光通信场景的完整产品解决方案。".repeat(3);

test("remediation outcome requires another automatic attempt when a targeted duplicate remains", () => {
  const result = buildEntryRemediationOutcome({
    previous: { sections: { 核心业务: duplicateText, 产品与服务: duplicateText } },
    next: { sections: { 核心业务: duplicateText, 产品与服务: duplicateText } },
    remediationPlan: {
      reasonCodes: ["duplicate_profile_sections"],
      targetFields: ["business.products"]
    },
    generationState: { status: "complete" }
  });

  assert.equal(result.status, "not_applied");
  assert.equal(result.requiresRetry, true);
  assert.deepEqual(result.retryReasons, ["duplicate_profile_sections_unresolved"]);
  assert.deepEqual(result.duplicatePairsAfter, [["核心业务", "产品与服务"]]);
});

test("remediation outcome distinguishes complete no-evidence research from a model timeout", () => {
  const input = {
    previous: { sections: { 经营进展: "" } },
    next: { sections: { 经营进展: "" } },
    remediationPlan: {
      reasonCodes: ["missing_core_sections"],
      targetSections: ["经营进展"]
    },
    supplemental: {
      source: { id: "source-1", publicPages: [{ url: "https://example.test" }] }
    }
  };

  const completed = buildEntryRemediationOutcome({
    ...input,
    generationState: { status: "complete" }
  });
  const timedOut = buildEntryRemediationOutcome({
    ...input,
    generationState: { status: "degraded" }
  });

  assert.equal(completed.status, "searched_without_supported_update");
  assert.equal(completed.requiresRetry, false);
  assert.equal(timedOut.status, "not_applied");
  assert.equal(timedOut.requiresRetry, true);
  assert.deepEqual(timedOut.retryReasons, ["targeted_generation_incomplete"]);
});

test("remediation outcome marks target improvement and duplicate resolution as applied", () => {
  const rewritten = "公司核心业务聚焦薄膜铌酸锂光电芯片的设计、制造与交付。".repeat(3);
  const result = buildEntryRemediationOutcome({
    previous: { sections: { 核心业务: duplicateText, 产品与服务: duplicateText } },
    next: { sections: { 核心业务: duplicateText, 产品与服务: rewritten } },
    remediationPlan: {
      reasonCodes: ["duplicate_profile_sections"],
      targetSections: ["产品与服务"]
    },
    generationState: { status: "complete" }
  });

  assert.equal(result.status, "applied");
  assert.equal(result.qualityImproved, true);
  assert.equal(result.requiresRetry, false);
  assert.deepEqual(result.changedTargetFields, ["sections.产品与服务"]);
  assert.deepEqual(result.duplicatePairsAfter, []);
});
