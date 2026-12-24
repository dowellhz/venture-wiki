"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  candidateKindsForHandler,
  compileCandidateEffect,
  defaultAutoApplyCandidateKinds,
  resolveCandidateExecutionConflicts,
  validateCandidatePayload
} = require("../shared/wiki-lint-candidate-registry.js");
const {
  buildFinding,
  normalizeCandidatesWithIssues
} = require("../quality/wiki-lint-finding-model.js");

test("candidate registry owns default auto-apply and relation command kinds", () => {
  assert.deepEqual(defaultAutoApplyCandidateKinds(), [
    "clean_source_text",
    "rebuild_citations",
    "rebuild_company_intro",
    "expire_pending_source",
    "normalize_section_punctuation"
  ]);
  assert.deepEqual(candidateKindsForHandler("relation-command"), [
    "rebuild_authoritative_relations",
    "add_content_connection",
    "repair_content_relations"
  ]);
});

test("candidate payload validation normalizes known fields and rejects malformed research queries", () => {
  const valid = validateCandidatePayload("web_research", {
    queries: [" first query ", "second query", "first query"],
    expectedVersion: "3"
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.payload, {
    queries: ["first query", "second query"],
    expectedVersion: 3
  });

  const invalid = validateCandidatePayload("web_research", {
    queries: ["q1", "q2", "q3", "q4"]
  });
  assert.equal(invalid.ok, false);
  assert.deepEqual(invalid.issues, [{ path: "payload.queries", reason: "max-3" }]);

  const unknown = validateCandidatePayload("invented_candidate", {});
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /unknown candidate kind/);
});

test("finding normalization preserves payload and keeps invalid candidates out of execution", () => {
  const finding = buildFinding({
    category: "company_field_gap",
    targetType: "entry",
    targetId: "entry_1",
    title: "示例公司",
    candidates: [{
      id: "research_1",
      kind: "web_research",
      label: "补充检索",
      recommended: true,
      payload: { queries: [" 示例公司 CEO "] }
    }, {
      id: "bad_1",
      kind: "invented_candidate",
      payload: {}
    }]
  }, {
    id: () => "lint_1",
    now: () => "2026-08-01T00:00:00.000Z"
  });

  assert.equal(finding.candidates.length, 1);
  assert.deepEqual(finding.candidates[0].payload, { queries: ["示例公司 CEO"] });
  assert.equal(finding.detail.candidateValidationIssues[0].candidateId, "bad_1");
});

test("auto-apply conflict policy keeps one candidate and records the rejected sibling", () => {
  const normalized = normalizeCandidatesWithIssues([{
    id: "rebuild_intro",
    kind: "rebuild_company_intro",
    autoApply: true,
    recommended: true
  }, {
    id: "normalize_sections",
    kind: "normalize_section_punctuation",
    autoApply: true
  }], "content_quality");

  assert.equal(normalized.candidates[0].autoApply, true);
  assert.equal(normalized.candidates[1].autoApply, false);
  assert.deepEqual(normalized.candidates[1].conflict, {
    group: "entry-content-write",
    keptCandidateId: "rebuild_intro"
  });
  assert.equal(normalized.issues[0].reason, "auto-apply-conflict");
});

test("effect compiler produces a typed auditable write intent", () => {
  const result = compileCandidateEffect({
    targetType: "entry",
    targetId: "entry_1"
  }, {
    id: "candidate_1",
    kind: "rebuild_citations",
    label: "重建引用",
    payload: { expectedVersion: 4, sourceRefs: ["source_1"] }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.effect, {
    kind: "entry-citations-rebuild",
    candidateKind: "rebuild_citations",
    classification: "fix",
    handler: "local",
    targetType: "entry",
    targetId: "entry_1",
    candidateId: "candidate_1",
    label: "重建引用",
    payload: { expectedVersion: 4, sourceRefs: ["source_1"] },
    preconditions: { expectedVersion: 4 }
  });
});

test("effect compiler rejects a candidate applied to the wrong target type", () => {
  const result = compileCandidateEffect({
    targetType: "source",
    targetId: "source_1"
  }, {
    id: "candidate_1",
    kind: "rebuild_citations",
    payload: {}
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /does not support target type/);
  assert.deepEqual(result.issues, [{ path: "targetType", reason: "unsupported-target-type" }]);
});

test("execution conflict planning defers a second write to the same target and conflict group", () => {
  const first = {
    finding: { id: "finding_1", targetType: "entry", targetId: "entry_1" },
    candidate: { id: "intro", kind: "rebuild_company_intro" }
  };
  const second = {
    finding: { id: "finding_2", targetType: "entry", targetId: "entry_1" },
    candidate: { id: "punctuation", kind: "normalize_section_punctuation" }
  };
  const independent = {
    finding: { id: "finding_3", targetType: "entry", targetId: "entry_1" },
    candidate: { id: "citations", kind: "rebuild_citations" }
  };

  const plan = resolveCandidateExecutionConflicts([first, second, independent]);

  assert.deepEqual(plan.selected, [first, independent]);
  assert.equal(plan.rejected.length, 1);
  assert.equal(plan.rejected[0].candidate.id, "punctuation");
  assert.equal(plan.rejected[0].conflictWith, "intro");
});
