"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildEntryContentRevision,
  createEntryQualityDecision
} = require("../quality/entry-quality-decision.js");

function decision(overrides = {}) {
  return {
    policyVersion: "entry-quality-policy-v1",
    profile: "financing_radar",
    outcome: "blocked",
    gateDecision: "blocked",
    quality: {
      status: "blocked",
      score: 42,
      findings: [{ severity: "error", category: "source_without_body", title: "来源不足", message: "需补充来源" }]
    },
    ...overrides
  };
}

test("quality decision identity is stable for one content and policy revision", () => {
  const subject = {
    id: "draft_1",
    title: "示例公司",
    type: "公司",
    summary: "摘要",
    sections: { CEO: "张三" },
    sourceIds: ["source_2", "source_1"]
  };
  const first = createEntryQualityDecision({
    subjectType: "draft",
    subject,
    decision: decision(),
    actor: "自动质量门禁",
    decidedAt: "2026-10-05T00:00:00Z"
  });
  const second = createEntryQualityDecision({
    subjectType: "draft",
    subject: { ...subject, sourceIds: ["source_1", "source_2"], quality: { score: 0 } },
    decision: decision(),
    actor: "自动质量门禁",
    decidedAt: "2026-10-05T00:01:00Z"
  });

  assert.equal(first.contentRevision, second.contentRevision);
  assert.equal(first.decisionId, second.decisionId);
  assert.equal(first.outcome, "blocked");
  assert.equal(first.findings[0].category, "source_without_body");
});

test("quality decision keeps a later bypass for the same content revision", () => {
  const input = {
    subjectType: "draft",
    subject: { id: "draft_1", title: "示例公司", type: "公司" },
    actor: "审核人",
    decidedAt: "2026-10-05T00:00:00Z"
  };
  const blocked = createEntryQualityDecision({ ...input, decision: decision({ outcome: "blocked" }) });
  const bypassed = createEntryQualityDecision({
    ...input,
    decision: decision({ outcome: "bypassed", bypassRequested: true })
  });

  assert.equal(blocked.contentRevision, bypassed.contentRevision);
  assert.notEqual(blocked.decisionFingerprint, bypassed.decisionFingerprint);
  assert.notEqual(blocked.decisionId, bypassed.decisionId);
});

test("quality decision changes identity when governed content changes", () => {
  const baseline = { id: "entry_1", title: "示例公司", type: "公司", summary: "旧摘要", sourceIds: [] };
  const changed = { ...baseline, summary: "新摘要" };

  assert.notEqual(buildEntryContentRevision(baseline), buildEntryContentRevision(changed));
});

test("published quality decision binds the database entry revision", () => {
  const record = createEntryQualityDecision({
    subjectType: "entry",
    subject: { id: "entry_1", title: "示例公司", type: "公司" },
    entryRevision: 8,
    draftId: "draft_1",
    decision: decision({ outcome: "allowed", gateDecision: "ready" }),
    actor: "审核人",
    decidedAt: "2026-10-05T00:00:00Z"
  });

  assert.equal(record.entryRevision, 8);
  assert.equal(record.draftId, "draft_1");
  assert.equal(record.outcome, "allowed");
});
