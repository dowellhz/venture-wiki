"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintAuditRoutingService } = require("../quality/wiki-lint-audit-routing-service.js");
const { buildAiReviewFindingInputs } = require("../quality/wiki-lint-ai-review-service.js");
const item = id => ({ entry: { id, type: "公司", status: "已发布", sourceIds: ["s"] }, sources: [{ id: "s" }] });
const route = (id, extra = {}) => ({ entryId: id, entry: { id, sourceIds: ["s"] }, sources: [{ id: "s" }], linked: false, ...extra });
function fixture(readFactAuditRouting) {
  const calls = [];
  const service = createWikiLintAuditRoutingService({ store: { readFactAuditRouting }, directReview: {
    reviewCompanyFactConflicts: async (items, context) => {
      calls.push({ items, context });
      return items.map(i => ({ entryId: i.entry.id, hasConflict: false, conflicts: [] }));
    }
  } });
  return { service, calls };
}
test("lint routing uses database association and provenance rather than caller supplied radar flags", async () => {
  const f = fixture(async () => [route("linked", { linked: true }), route("ordinary"),
    route("orphan", { sources: [{ id: "s", origin: "financing_radar" }] })]);
  const result = await f.service.reviewCompanyFactConflicts([item("linked"), item("ordinary"), item("orphan")]);
  assert.deepEqual(f.calls[0].items.map(i => i.entry.id), ["ordinary"]);
  assert.equal(result.find(r => r.entryId === "linked").reason, "durable_radar_audit");
  assert.equal(result.find(r => r.entryId === "orphan").reason, "candidate_identity_required");
});
test("lint routing never falls back to a model on unavailable, ambiguous or incomplete provenance", async () => {
  for (const read of [undefined, async () => { throw new Error("database down"); }, async () => [],
    async () => [route("e"), route("e")], async () => [route("e", { sources: [] })],
    async () => [route("e", { sources: [{ id: "wrong" }] })],
    async () => [route("e", { entry: { id: "e", sourceIds: {} } })]]) {
    const f = fixture(read);
    const result = await f.service.reviewCompanyFactConflicts([item("e")]);
    assert.equal(result[0].auditState, "blocked");
    assert.equal(result[0].reason, "routing_unavailable");
    assert.equal(f.calls.length, 0);
  }
});
test("lint routing pages the full supported 1000-entry batch without dropping ordinary entries", async () => {
  const pages = [];
  const f = fixture(async ids => { pages.push(ids); return ids.map(id => route(id)); });
  const items = Array.from({ length: 1000 }, (_, index) => item(`e${index}`));
  const result = await f.service.reviewCompanyFactConflicts(items);
  assert.equal(pages.length, 10);
  assert.ok(pages.every(page => page.length === 100));
  assert.equal(result.length, 1000);
  assert.deepEqual(f.calls[0].items, items);
});
test("lint routing propagates cancellation after database wait and preserves budgeted worker context", async () => {
  const controller = new AbortController();
  const f = fixture(async () => { controller.abort(new Error("stopped")); return [route("e")]; });
  await assert.rejects(f.service.reviewCompanyFactConflicts([item("e")], { signal: controller.signal }), /stopped/);
  assert.equal(f.calls.length, 0);
  const context = { modelCallBudget: {}, checkpointData: { saved: true } };
  await f.service.reviewCompanyFactConflicts([item("e")], context);
  assert.equal(f.calls[0].context, context);
});
test("lint finding projection makes deferred and blocked audits visible without claiming a clean review", async () => {
  const f = fixture(async () => [route("linked", { linked: true })]);
  const findings = await buildAiReviewFindingInputs({ entries: [item("linked").entry, item("missing").entry], sources: [{ id: "s" }] }, { aiReviewService: f.service });
  assert.equal(findings.length, 2);
  assert.ok(findings.every(finding => finding.category === "fact_audit_status" && finding.candidates.length === 0));
  assert.equal(findings.find(finding => finding.targetId === "linked").detail.auditState, "deferred");
  assert.equal(findings.find(finding => finding.targetId === "missing").severity, "warn");
  assert.equal(f.calls.length, 0);
});

test("audit status remains non-actionable through finding normalization, remediation and stale research requests", async () => {
  const { buildFinding } = require("../quality/wiki-lint-finding-model.js");
  const { planLintRemediations } = require("../quality/wiki-lint-remediation-planner.js");
  const { createWikiLintResearchAction } = require("../server/wiki-lint-research-action.js");
  const finding = buildFinding({ category: "fact_audit_status", targetType: "entry", targetId: "e", candidates: [] }, { id: () => "f", now: () => "now" });
  assert.deepEqual(finding.candidates, []);
  assert.equal(finding.preview, null);
  assert.deepEqual(planLintRemediations([finding]), []);
  const action = createWikiLintResearchAction({ readState: async () => ({ lintFindings: [{ ...finding, candidates: [{ kind: "web_research" }] }] }),
    ingestService: { ingestMaterials: async () => assert.fail("status must not trigger research") } });
  assert.equal((await action.researchWikiLintFinding({ findingId: "f" })).code, "FACT_AUDIT_STATUS_ONLY");
});
