"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { decideRemediationQueueAction, remediationInputRevision } = require("../quality/wiki-lint-remediation-queue-policy.js");
const { remediationJobId } = require("../quality/wiki-lint-remediation-chain.js");
const input = { entryId: "e", finding: { id: "f", targetType: "entry", targetId: "e", status: "open", category: "citation_missing" },
  targetField: "citations", businessTaskId: "original", inputRevision: "a".repeat(64), at: "2026-09-29T00:00:00.000Z" };
const chainFor = job => ({ version: 1, ...job.payload, startedAt: input.at, rootJobId: remediationJobId({ ...job.payload, attempt: 1 }), headJobId: job.id });

test("repair retries preserve the frozen chain and only reusable research and patch artifacts", () => {
  const root = decideRemediationQueueAction(input).job;
  const previousJob = { ...root, status: "failed", checkpoint: { wikiLintResearch: { saved: "sources" }, wikiLintPatch: { saved: "patch" }, unrelated: "drop" } };
  const next = decideRemediationQueueAction({ ...input, at: "2026-09-29T02:00:00.000Z", inputRevision: "b".repeat(64), previousJob, chain: chainFor(root) }).job;
  assert.equal(next.payload.attempt, 2);
  assert.equal(next.payload.retryDeadline, root.payload.retryDeadline);
  assert.equal(next.payload.retryLimit, root.payload.retryLimit);
  assert.equal(next.payload.retryOfJobId, root.id);
  assert.equal(next.payload.notBefore, "2026-09-29T02:05:00.000Z");
  assert.deepEqual(next.checkpoint, { wikiLintResearch: { saved: "sources" }, wikiLintPatch: { saved: "patch" } });
  next.checkpoint.wikiLintPatch.saved = "changed";
  assert.equal(previousJob.checkpoint.wikiLintPatch.saved, "patch");
  assert.equal(decideRemediationQueueAction({ ...input, previousJob, chain: chainFor(root) }).job.id, next.id);
});

test("repair cannot reset missing history, enlarge limits or change business ownership", () => {
  const root = decideRemediationQueueAction(input).job;
  const previousJob = { ...root, status: "failed" };
  const base = { ...input, previousJob, chain: chainFor(root) };
  for (const patch of [{ chain: null }, { previousJob: null }, { businessTaskId: "new" },
    { targetField: "summary" }, { chain: { ...base.chain, attempt: 2 } },
    { chain: { ...base.chain, retryLimit: 4 } }, { chain: { ...base.chain, rootJobId: "" } },
    { previousJob: { ...previousJob, payload: { ...root.payload, retryDeadline: "2026-10-01T00:00:00.000Z" } } }]) {
    const result = decideRemediationQueueAction({ ...base, ...patch });
    assert.equal(result.allowed === true, false);
    assert.equal(result.job, undefined);
  }
  assert.equal(decideRemediationQueueAction({ ...base, at: "2026-09-30T00:00:00.000Z" }).reason, "retry_exhausted");
  const second = decideRemediationQueueAction(base).job;
  const third = decideRemediationQueueAction({ ...input, previousJob: { ...second, status: "failed" }, chain: chainFor(second) }).job;
  assert.equal(decideRemediationQueueAction({ ...input, previousJob: { ...third, status: "failed" }, chain: chainFor(third) }).reason, "retry_exhausted");
});

test("repair deduplicates active and completed input, and refuses cancelled or budget blocked work", () => {
  const root = decideRemediationQueueAction(input).job;
  const base = { ...input, previousJob: root, chain: chainFor(root) };
  assert.equal(decideRemediationQueueAction(base).duplicate, true);
  const completed = { ...root, status: "completed", result: { record: { inputRevision: input.inputRevision } } };
  assert.equal(decideRemediationQueueAction({ ...base, previousJob: completed }).reason, "completed");
  assert.equal(decideRemediationQueueAction({ ...base, inputRevision: "b".repeat(64), previousJob: completed }).job.payload.attempt, 2);
  assert.equal(decideRemediationQueueAction({ ...base, previousJob: { ...root, status: "completed" } }).ok, false);
  assert.equal(decideRemediationQueueAction({ ...base, previousJob: { ...root, status: "cancelled" } }).reason, "cancelled");
  for (const code of ["MODEL_BUDGET_EXHAUSTED", "RADAR_MODEL_BUDGET_RETIRED", "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED"]) {
    assert.equal(decideRemediationQueueAction({ ...base, previousJob: { ...root, status: "failed", result: { code } } }).reason, "budget_or_identity_blocked");
  }
  assert.equal(decideRemediationQueueAction({ ...base, previousJob: { ...root, status: "failed",
    result: { code: "REMEDIATION_PATCH_REJECTED", error: "empty-patch" } } }).reason, "non_retryable_result");
  assert.equal(decideRemediationQueueAction({ ...base, previousJob: { ...root, status: "failed",
    result: { code: "REMEDIATION_PATCH_REJECTED", error: "invalid-model-output" } } }).allowed, true);
  assert.equal(decideRemediationQueueAction({ ...input, finding: { ...input.finding, status: "resolved" } }).reason, "finding_closed");
  assert.equal(decideRemediationQueueAction({ ...input, finding: { ...input.finding, category: "cross_page_contradiction" } }).reason, "no_automatic_plan");
});

test("repair input identity is source-order independent and binds finding, complete evidence and target field", () => {
  const snapshot = { entry: { id: "e", summary: "body" }, finding: input.finding, targetField: input.targetField,
    sources: [{ id: "b", parsedText: "evidence" }, { id: "a", pages: [{ content: "page" }] }] };
  const revision = remediationInputRevision(snapshot);
  assert.equal(revision, remediationInputRevision({ ...snapshot, sources: [...snapshot.sources].reverse() }));
  for (const patch of [{ entry: { ...snapshot.entry, summary: "new" } }, { finding: { ...input.finding, category: "citation_unverified" } },
    { targetField: "summary" }, { sources: [{ ...snapshot.sources[0], parsedText: "updated" }, snapshot.sources[1]] }]) {
    assert.notEqual(revision, remediationInputRevision({ ...snapshot, ...patch }));
  }
});


test("CEO target migration continues stable job lineage and cannot renew attempts or time", () => {
  const legacyInput = { ...input, targetField: "sections.创始团队", finding: { ...input.finding, category: "company_field_gap", detail: { missingFields: ["创始团队"] } } };
  const root = decideRemediationQueueAction(legacyInput).job;
  const chain = chainFor(root);
  const migrating = { ...input, targetField: "sections.CEO", finding: { ...input.finding, category: "thin_ceo_profile" },
    previousJob: { ...root, status: "failed" }, chain };
  const child = decideRemediationQueueAction(migrating).job;
  assert.equal(child.payload.attempt, 2);
  assert.equal(child.payload.retryDeadline, root.payload.retryDeadline);
  assert.equal(child.payload.retryOfJobId, root.id);
  assert.equal(child.payload.lineageTargetField, "sections.创始团队");
  assert.equal(child.id, remediationJobId({ ...root.payload, attempt: 2 }));
  const migratedChain = { ...chainFor(child), targetMigration: { from: "sections.创始团队", to: "sections.CEO", afterAttempt: 1, previousHeadJobId: root.id } };
  const { validateRemediationChain } = require("../quality/wiki-lint-remediation-chain.js");
  assert.equal(validateRemediationChain({ jobId: child.id, payload: child.payload, chain: migratedChain }).ok, true);
  const third = decideRemediationQueueAction({ ...migrating, previousJob: { ...child, status: "failed" }, chain: migratedChain }).job;
  assert.equal(third.payload.attempt, 3);
  const thirdChain = { ...chainFor(third), targetMigration: migratedChain.targetMigration };
  assert.equal(decideRemediationQueueAction({ ...migrating, previousJob: { ...third, status: "failed" }, chain: thirdChain }).reason, "retry_exhausted");
  for (const bad of [{ ...migratedChain, targetMigration: undefined }, { ...migratedChain, targetMigration: { ...migratedChain.targetMigration, afterAttempt: 2 } },
    { ...migratedChain, lineageTargetField: "summary" }]) {
    assert.equal(validateRemediationChain({ jobId: child.id, payload: child.payload, chain: bad }).ok, false);
  }
  assert.equal(decideRemediationQueueAction({ ...migrating, previousJob: { ...root, status: "cancelled" } }).reason, "cancelled");
  assert.equal(decideRemediationQueueAction({ ...migrating, previousJob: { ...root, status: "failed", result: { code: "MODEL_BUDGET_EXHAUSTED" } } }).reason, "budget_or_identity_blocked");
  assert.equal(validateRemediationChain({ jobId: root.id, payload: root.payload, chain: { ...chain, migratedToField: "sections.CEO" } }).ok, false);
});
