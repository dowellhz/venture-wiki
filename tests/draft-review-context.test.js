"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  compactDraftReviewContext,
  draftRequiresHumanReview,
  draftReviewReasons
} = require("../entry/draft-review-context.js");

test("draft review context keeps bounded high-priority reasons", () => {
  const draft = {
    quality: {
      status: "blocked",
      score: 61,
      findings: [
        { severity: "warning", category: "material_evidence_weak", title: "格式", message: "段落偏长" },
        { severity: "error", category: "company_generation_incomplete", title: "来源", message: "关键来源不足" },
        { severity: "critical", category: "entity_identity_unresolved", title: "冲突", message: "主体身份冲突" },
        { severity: "info", title: "提示", message: "可补充图片" }
      ]
    }
  };

  assert.deepEqual(compactDraftReviewContext(draft), {
    status: "blocked",
    score: 61,
    findings: [
      { severity: "critical", category: "entity_identity_unresolved", title: "冲突", message: "主体身份冲突" },
      { severity: "error", category: "company_generation_incomplete", title: "来源", message: "关键来源不足" },
      { severity: "warning", category: "material_evidence_weak", title: "格式", message: "段落偏长" }
    ]
  });
  assert.deepEqual(draftReviewReasons(draft), ["主体身份冲突"]);
});

test("only explicit blocked or review states enter the manual inbox", () => {
  assert.equal(draftRequiresHumanReview({ quality: { status: "blocked" } }), false);
  assert.equal(draftRequiresHumanReview({ quality: { status: "review" } }), false);
  assert.equal(draftRequiresHumanReview({ status: "blocked" }), false);
  assert.equal(draftRequiresHumanReview({ reviewStatus: "manual_review" }), true);
  assert.equal(draftRequiresHumanReview({
    quality: {
      status: "blocked",
      findings: [{ severity: "error", category: "entity_identity_unresolved" }]
    }
  }), true);
  assert.equal(draftRequiresHumanReview({
    quality: {
      status: "blocked",
      findings: [{ severity: "error", category: "company_identity_mismatch" }]
    }
  }), false);
  assert.equal(draftRequiresHumanReview({
    quality: {
      status: "review",
      findings: [{ severity: "warn", category: "company_evidence_conflict" }]
    }
  }), false);
  assert.equal(draftRequiresHumanReview({
    quality: {
      status: "blocked",
      findings: [{ severity: "error", category: "company_evidence_conflict" }]
    }
  }), true);
  assert.equal(draftRequiresHumanReview({ quality: { status: "ready" } }), false);
  assert.equal(draftRequiresHumanReview({ status: "草稿" }), false);
});

test("draft review reasons only expose findings that require a human decision", () => {
  const reasons = draftReviewReasons({
    quality: {
      status: "blocked",
      findings: [
        { severity: "error", category: "company_generation_incomplete", message: "系统自动补齐" },
        { severity: "error", category: "entity_identity_unresolved", message: "主体身份冲突" },
        { severity: "warn", category: "material_evidence_weak", message: "系统自动补搜" }
      ]
    }
  });

  assert.deepEqual(reasons, ["主体身份冲突"]);
});
