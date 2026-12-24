"use strict";
const { assertTextFragment } = require("./helpers/text-assertions.js");

const assert = require("node:assert/strict");
const test = require("node:test");
const { createFinancingEntityEvidenceRecoveryService } = require("../radar-company/financing-entity-evidence-recovery-service.js");
const { isRetainedDraftRecoveryCandidate } = require("../radar-company/financing-retained-draft-recovery-service.js");

function fixture({ target = "domestic", quote = "示例公司总部位于中国", rejectModel = false, budgetBlocked = false,
  emptySearch = false, archivedSource = false,
  draft = { id: "draft", type: "公司", sourceIds: ["source"] } } = {}) {
  let at = Date.parse("2026-11-19T03:00:00Z");
  const candidate = {
    id: "candidate", companyName: "示例公司", autoIngestDraftId: "draft",
    autoIngestStatus: "failed", autoIngestDisposition: "manual-review",
    autoIngestFailureCategory: "entity-routing-evidence",
    autoIngestTaskId: "original-task", sourceText: "原始融资正文",
    workflow: { stage: "manual_review", outcome: "blocked", blockingCode: "entity-routing-evidence" }
  };
  const state = { financingRadar: { candidates: [candidate] } };
  let checkpoint = {};
  let failed = false;
  const calls = [];
  const queries = [];
  const page = { url: "https://example.com/about", fullText: true,
    rawText: `${"导航和页脚 ".repeat(800)}示例公司总部位于${target === "overseas" ? "德国" : "中国"}。该公司官网提供了详细的主体注册信息和融资公告正文，列明了本轮融资对应的主体。` };
  const workCoordinator = {
    isDurable: () => true,
    claimCandidate: async () => ({ ok: true, claimed: true, claim: {
      candidate: { ...candidate }, work: { checkpoint }
    } }),
    checkpointCandidate: async (claim, patch) => {
      calls.push(patch.step);
      checkpoint = structuredClone(patch);
      return { ok: true, claim: { ...claim, work: { checkpoint } } };
    },
    releaseCandidate: async (claim, update) => {
      checkpoint = structuredClone(update.checkpoint);
      return { ok: true, claim: { candidate: { ...claim.candidate, ...update.candidatePatch } } };
    }
  };
  const service = createFinancingEntityEvidenceRecoveryService({
    searchPort: { searchCompany: async (_name, plan, context) => {
      calls.push("search");
      queries.push(plan);
      assert.ok(context.modelCallBudget && context.signal);
      return { pages: emptySearch ? [] : [page] };
    } },
    workCoordinator,
    prepareBudget: async claim => {
      assert.equal(claim.candidate.autoIngestTaskId, "original-task");
      return budgetBlocked ? { ok: false, claim, code: "MODEL_BUDGET_EXHAUSTED" }
        : { ok: true, claim, context: { modelCallBudget: {} } };
    },
    normalizeCandidate: async (input, _config, context) => {
      calls.push("model");
      assert.ok(context.modelCallBudget && context.signal);
      assertTextFragment(input.sourceText, "example.com/about");
      if (rejectModel && !failed) {
        failed = true;
        throw new Error("temporary outage");
      }
      return { companyName: candidate.companyName, semanticNormalization: { status: "confirmed" },
        entityRouting: { status: "grounded", targetLibrary: target, confidence: 0.96,
          countryOrRegion: target === "domestic" ? "中国" : "德国", evidenceQuote: quote } };
    },
    readDraftById: async () => draft,
    readSourcesByIds: async () => archivedSource ? [{ publicPages: [page] }] : [],
    now: () => at
  });
  return { candidate, calls, queries, checkpoint: () => checkpoint, recover: () => service.recover(state, {}),
    restoreBlocked: (code, searches = 0) => {
      candidate.workflow = { stage: "evidence_pending", outcome: "blocked", nextAction: "await_new_evidence",
        blockingCode: "source_evidence_exhausted" };
      candidate.entityEvidenceRecovery = { code };
      checkpoint = { entityEvidenceRecovery: { version: 1, draftId: "draft", startedAt: at, searches, models: 0, sources: [] } };
    },
    advance: () => { at += 15 * 60_000; } };
}

test("historical blocked drafts use persisted sources and original budget before entering existing publish recovery", async () => {
  const f = fixture();
  await f.recover();
  assert.deepEqual(f.calls, ["entity_search_reserved", "search", "entity_sources_saved", "entity_model_reserved", "model"]);
  assert.equal(f.candidate.workflow.stage, "draft_recoverable");
  assert.equal(f.candidate.autoIngestFailureCategory, "");
  assert.equal(isRetainedDraftRecoveryCandidate(f.candidate), true);
  assert.equal(f.candidate.autoIngestDraftId, "draft");
  assert.equal(f.candidate.sourceText, "原始融资正文");
  assert.equal(f.candidate.entityRouting.evidenceSourceUrl, "https://example.com/about");
});

test("an unsupported quote or a budget block never releases a draft to publication", async () => {
  for (const options of [{ quote: "资料中不存在的引文" }, { budgetBlocked: true }]) {
    const f = fixture(options);
    await f.recover();
    assert.equal(f.candidate.workflow.nextAction, "await_new_evidence");
    assert.equal(isRetainedDraftRecoveryCandidate(f.candidate), false);
    const calls = f.calls.slice();
    await f.recover();
    assert.deepEqual(f.calls, calls);
    if (options.budgetBlocked) {
      assert.equal(f.calls.includes("model"), false);
      assert.equal(f.calls.includes("search"), false);
      assert.match(f.candidate.autoIngestError, /模型预算/);
    }
  }
});

test("a transient model failure resumes the saved evidence without searching again", async () => {
  const f = fixture({ rejectModel: true });
  await f.recover();
  assert.equal(f.candidate.workflow.nextAction, "supplement_entity_evidence");
  f.advance();
  await f.recover();
  assert.equal(f.calls.filter(call => call === "search").length, 1);
  assert.equal(f.checkpoint().entityEvidenceRecovery.models, 2);
  assert.equal(f.candidate.workflow.stage, "draft_recoverable");
});

test("confirmed overseas candidates archive the CN candidate and preserve the draft reference", async () => {
  const f = fixture({ target: "overseas", quote: "示例公司总部位于德国" });
  await f.recover();
  assert.equal(f.candidate.workflow.outcome, "archived");
  assert.equal(f.candidate.autoIngestDraftId, "draft");
});

test("an empty result makes one scheduled search with different queries and then stops", async () => {
  const f = fixture({ emptySearch: true });
  await f.recover();
  assert.equal(f.candidate.workflow.nextAction, "supplement_entity_evidence");
  await f.recover();
  assert.equal(f.queries.length, 1);
  f.advance();
  await f.recover();
  assert.equal(f.queries.length, 2);
  assert.notDeepEqual(f.queries[0], f.queries[1]);
  assert.equal(f.candidate.workflow.nextAction, "await_new_evidence");
  assert.equal(f.checkpoint().entityEvidenceRecovery.code, "entity_evidence_search_exhausted");
  assert.equal(f.calls.includes("model"), false);
});

test("an empty search can reuse a retained full-text source from the linked draft", async () => {
  const f = fixture({ emptySearch: true, archivedSource: true });
  await f.recover();
  assert.equal(f.candidate.workflow.stage, "draft_recoverable");
  assert.equal(f.candidate.entityRouting.evidenceSourceUrl, "https://example.com/about");
});

test("a previously closed empty search resumes only its remaining search attempt", async () => {
  const f = fixture({ emptySearch: true });
  f.restoreBlocked("entity_evidence_no_sources", 1);
  await f.recover();
  assert.equal(f.queries.length, 1);
  assert.equal(f.checkpoint().entityEvidenceRecovery.searches, 2);
  assert.equal(f.candidate.workflow.nextAction, "await_new_evidence");
  await f.recover();
  assert.equal(f.queries.length, 1);
});

test("a draft archived for expiry removes its current and historical candidates from open work", async () => {
  for (const historical of [false, true]) {
    const f = fixture({ draft: { id: "draft", type: "公司", lifecycleStatus: "已归档", archiveReason: "draft-review-retention-expired" } });
    if (historical) f.restoreBlocked("draft_unavailable");
    await f.recover();
    assert.equal(f.candidate.workflow.outcome, "archived");
    assert.equal(f.candidate.archiveReason, "expired-retained-draft");
    assert.equal(f.candidate.autoIngestDraftId, "draft");
    assert.equal(f.candidate.autoIngestTaskId, "original-task");
    assert.equal(f.candidate.sourceText, "原始融资正文");
    assert.equal(f.checkpoint().entityEvidenceRecovery.draftArchiveReason, "draft-review-retention-expired");
    assert.deepEqual(f.calls, []);
  }
});

test("missing or differently archived drafts remain visible and are not treated as expired", async () => {
  for (const draft of [null, { id: "draft", type: "公司", lifecycleStatus: "已归档", archiveReason: "other" }]) {
    const f = fixture({ draft });
    f.restoreBlocked("draft_unavailable");
    await f.recover();
    assert.equal(f.candidate.workflow.nextAction, "await_new_evidence");
    assert.equal(f.candidate.entityEvidenceRecovery.code, "draft_not_recoverable");
    assert.deepEqual(f.calls, []);
  }
});

test("a restored historical draft can rejoin bounded automatic recovery", async () => {
  const f = fixture();
  f.restoreBlocked("draft_unavailable");
  await f.recover();
  assert.equal(f.candidate.workflow.nextAction, "supplement_entity_evidence");
  assert.deepEqual(f.calls, []);
  f.advance();
  await f.recover();
  assert.equal(f.candidate.workflow.stage, "draft_recoverable");
});

test("one pass reserves three candidate slots and puts a due retry first", async () => {
  const base = fixture().candidate;
  const candidates = ["a", "b", "c", "retry", "future"].map(id => ({ ...base, id }));
  for (const [id, at] of [["retry", "2026-11-19T02:00:00Z"], ["future", "2026-11-19T04:00:00Z"]]) {
    const candidate = candidates.find(item => item.id === id);
    candidate.workflow = { ...base.workflow, stage: "evidence_pending", nextAction: "supplement_entity_evidence", nextActionAt: at };
  }
  const claimed = [];
  const service = createFinancingEntityEvidenceRecoveryService({
    workCoordinator: { isDurable: () => true, claimCandidate: async candidate => {
      claimed.push(candidate.id);
      return { ok: true, claimed: false };
    } },
    searchPort: { searchCompany() {} }, prepareBudget() {}, normalizeCandidate() {}, readDraftById() {},
    now: () => Date.parse("2026-11-19T03:00:00Z")
  });
  await service.recover({ financingRadar: { candidates } }, {});
  assert.deepEqual(claimed, ["retry", "a", "b"]);
});
