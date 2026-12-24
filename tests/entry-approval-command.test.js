"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryApprovalCommand } = require("../entry/entry-approval-command.js");

function createFixture(overrides = {}) {
  const calls = [];
  const draft = { id: "d1", title: "Acme", type: "公司", sourceIds: ["s1"] };
  const sources = [{ id: "s1", channel: "US公司雷达" }];
  const repo = {
    findDraftById: (id) => id === "d1" ? draft : null,
    findSourcesByIds: (ids) => Array.isArray(ids) && ids.length ? sources : []
  };
  const command = createEntryApprovalCommand({
    canUseDraftApprovalRepository: () => false,
    approveDraftWithRepository: async (payload) => ({ ok: true, repository: true, payload }),
    appendAuditEvent: async (...args) => calls.push(["audit", ...args]),
    readState: async () => ({ drafts: [draft], sources }),
    wikiRepository: () => repo,
    hasNoEvidence: () => false,
    applyAutoFixDraftRecords: () => ({ changed: false, fixed: [] }),
    appendAutoFixAudit: async (...args) => calls.push(["fix-audit", ...args]),
    pipeline: {},
    localStateAdapter: { readApprovalState: async () => ({ drafts: [draft], sources }) },
    ...overrides
  });
  return { command, calls, draft, sources, repo };
}

test("entry approval command delegates repository approvals", async () => {
  const fixture = createFixture({ canUseDraftApprovalRepository: () => true });
  const result = await fixture.command.approveDraft({ draftId: "d1" });
  assert.equal(result.repository, true);
  assert.equal(result.payload.draftId, "d1");
});

test("entry approval command refuses full-state fallback in authoritative mode", async () => {
  let localReads = 0;
  const fixture = createFixture({
    allowLocalStateFallback: false,
    localStateAdapter: {
      readApprovalState: async () => {
        localReads += 1;
        return {};
      }
    }
  });

  await assert.rejects(
    () => fixture.command.approveDraft({ draftId: "d1" }),
    { code: "ENTRY_WORKFLOW_REPOSITORY_REQUIRED", retryable: false }
  );
  assert.equal(localReads, 0);
});

test("entry approval command reports missing drafts and evidence", async () => {
  let fixture = createFixture({ wikiRepository: () => ({ findDraftById: () => null }) });
  let result = await fixture.command.approveDraftInState({ drafts: [] }, { draftId: "missing" });
  assert.equal(result.ok, false);
  assert.equal(result.error, "Draft not found");

  fixture = createFixture({ hasNoEvidence: () => true });
  result = await fixture.command.approveDraftInState({ drafts: [fixture.draft] }, { draftId: "d1", autoApproved: true });
  assert.equal(result.ok, false);
  assert.match(result.error, /没有可用来源/);
  assert.equal(fixture.calls[0][1], "draft.approve.blocked");
  assert.equal(fixture.calls[0][2].actor, "自动确认");
});

test("entry approval auto-fix skips manual and non-radar approvals", async () => {
  const fixture = createFixture();
  assert.equal(await fixture.command.maybeAutoFixBeforeAutoApproval({ repo: fixture.repo, draft: fixture.draft, payload: {} }), null);
  assert.equal(await fixture.command.maybeAutoFixBeforeAutoApproval({ repo: fixture.repo, draft: { ...fixture.draft, sourceIds: [] }, payload: { autoApproved: true } }), null);
});

test("entry approval auto-fix skips explicitly targeted drafts", async () => {
  let applied = 0;
  const fixture = createFixture({
    applyAutoFixDraftRecords: () => {
      applied += 1;
      return { changed: true, fixed: ["sections"] };
    }
  });

  assert.equal(await fixture.command.maybeAutoFixBeforeAutoApproval({
    repo: fixture.repo,
    draft: fixture.draft,
    payload: {
      autoApproved: true,
      qualityProfile: "financing_radar",
      targetFields: ["技术与产品壁垒", "竞争格局与差异化"]
    }
  }), null);
  assert.equal(await fixture.command.maybeAutoFixBeforeAutoApproval({
    repo: fixture.repo,
    draft: fixture.draft,
    payload: {
      autoApproved: true,
      qualityProfile: "financing_radar",
      remediationPlan: { targetSections: ["技术与产品壁垒"] }
    }
  }), null);
  assert.equal(applied, 0);
});

test("entry approval auto-fix returns unchanged repairs without auditing", async () => {
  const fixture = createFixture({ applyAutoFixDraftRecords: (_draft, sources, payload) => {
    assert.equal(sources.length, 1);
    assert.equal(payload.qualityProfile, "us_company_radar");
    assert.equal(payload.actor, "reviewer");
    return { changed: false, fixed: [] };
  } });
  const result = await fixture.command.maybeAutoFixBeforeAutoApproval({
    repo: fixture.repo,
    draft: fixture.draft,
    payload: { autoApproved: true, qualityProfile: "us_company_radar" },
    reviewer: "reviewer"
  });
  assert.equal(result.changed, false);
  assert.deepEqual(fixture.calls, []);
});

test("entry approval auto-fix audits changed repairs and contains audit failure", async () => {
  const fixture = createFixture({
    applyAutoFixDraftRecords: () => ({ changed: true, fixed: ["summary"] }),
    appendAutoFixAudit: async () => { throw new Error("audit down"); }
  });
  const result = await fixture.command.maybeAutoFixBeforeAutoApproval({
    repo: fixture.repo,
    draft: fixture.draft,
    payload: { autoApproved: true, qualityProfile: "financing_radar", reviewer: "payload reviewer" },
    reviewer: ""
  });
  assert.equal(result.changed, true);
});
