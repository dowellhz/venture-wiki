"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  ApprovalIdentityResolutionStep
} = require("../entry/entry-approval-identity-resolution-step.js");

function baseContext(overrides = {}) {
  const entries = [];
  return {
    type: "公司",
    title: "星辰科技",
    draft: { id: "draft_1", draftRevision: "revision_1", sourceIds: ["source_1"] },
    normalizedDraft: { id: "draft_1", companyAliases: ["北京星辰"] },
    state: { drafts: [{ id: "draft_1" }], entries },
    repo: {
      findCompanyEntryByNameOrAlias: () => null,
      findEntryByTitleAndType: () => null,
      findEntryById: (entryId) => entries.find((entry) => entry.id === entryId) || null
    },
    ...overrides
  };
}

test("entry approval identity step permits a durably approved new identity", async () => {
  const requests = [];
  const step = new ApprovalIdentityResolutionStep({
    resolveEntityBeforeCreate: async (request) => {
      requests.push(request);
      return { ok: true, allowCreate: true, decision: { outcome: "create_new" }, candidates: [] };
    }
  });

  const result = await step.process(baseContext());

  assert.equal(result.shouldStop, undefined);
  assert.equal(result.identityResolution.allowCreate, true);
  assert.deepEqual(requests[0], {
    entityType: "company",
    name: "星辰科技",
    aliases: ["北京星辰"],
    scopeKey: "cn:entry-candidate",
    subjectType: "entry_draft",
    subjectId: "draft_1",
    subjectRevision: "revision_1",
    record: { id: "draft_1", companyAliases: ["北京星辰"] },
    evidence: { sourceIds: ["source_1"], entryType: "公司" }
  });
});

test("entry approval identity step keeps an ambiguous draft visible for review", async () => {
  const context = baseContext();
  const step = new ApprovalIdentityResolutionStep({
    resolveEntityBeforeCreate: async () => ({
      ok: true,
      allowCreate: false,
      requiresManualReview: true,
      candidates: [{ identityId: "identity_1" }],
      decision: { outcome: "manual_review", reason: "same-name candidates" }
    })
  });

  const result = await step.process(context);

  assert.equal(result.shouldStop, true);
  assert.equal(result.result.ok, false);
  assert.equal(result.result.code, "IDENTITY_MANUAL_REVIEW_REQUIRED");
  assert.equal(result.result.contentRetained, true);
  assert.equal(context.state.drafts.length, 1);
});

test("entry approval identity step redirects a proven match to its existing Entry", async () => {
  const existing = { id: "entry_1", type: "公司", title: "星辰科技" };
  const context = baseContext({
    repo: {
      findCompanyEntryByNameOrAlias: () => null,
      findEntryByTitleAndType: () => null,
      findEntryById: (entryId) => entryId === existing.id ? existing : null
    }
  });
  const step = new ApprovalIdentityResolutionStep({
    resolveEntityBeforeCreate: async () => ({
      ok: true,
      allowCreate: false,
      matchedIdentityId: "identity_1",
      candidates: [{
        identityId: "identity_1",
        canonicalResourceType: "wiki_entry",
        canonicalResourceId: "entry_1"
      }],
      decision: { outcome: "matched" }
    })
  });

  const result = await step.process(context);

  assert.equal(result.shouldStop, undefined);
  assert.equal(result.identityExistingEntry, existing);
});

test("entry approval identity step skips resolution when the scoped state already has the entity", async () => {
  let calls = 0;
  const existing = { id: "entry_1", type: "公司", title: "星辰科技" };
  const step = new ApprovalIdentityResolutionStep({
    resolveEntityBeforeCreate: async () => { calls += 1; }
  });
  const result = await step.process(baseContext({
    repo: {
      findCompanyEntryByNameOrAlias: () => existing,
      findEntryByTitleAndType: () => null,
      findEntryById: () => existing
    }
  }));

  assert.equal(result.identityExistingEntry, existing);
  assert.equal(calls, 0);
});
