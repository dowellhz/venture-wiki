"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPersonCeoIngestService
} = require("../person/ceo/person-ceo-ingest-service.js");

function company() {
  return {
    id: "company_1",
    entryRevision: 3,
    type: "公司",
    title: "星辰科技",
    status: "已发布",
    companyIntroData: { basicInfo: { CEO: "张伟" } },
    sections: {}
  };
}

test("CEO person creation proceeds only after Identity permits create-new", async () => {
  const requests = [];
  const state = { entries: [company()] };
  const service = createPersonCeoIngestService({
    resolveEntityBeforeCreate: async (request) => {
      requests.push(request);
      return { ok: true, allowCreate: true, decision: { outcome: "create_new" } };
    }
  });

  const result = await service.upsertCeoPersonsForCompany(state, state.entries[0]);

  assert.equal(result.changed, true);
  assert.equal(result.identityReviews.length, 0);
  assert.equal(state.entries.filter((entry) => entry.type === "人物").length, 1);
  assert.equal(requests[0].subjectRevision, "3");
  assert.equal(requests[0].evidence.companyEntryId, "company_1");
});

test("CEO person creation retains an ambiguous identity for review instead of duplicating it", async () => {
  const state = { entries: [company()] };
  const service = createPersonCeoIngestService({
    resolveEntityBeforeCreate: async () => ({
      ok: true,
      allowCreate: false,
      requiresManualReview: true,
      candidates: [{ identityId: "identity_1" }],
      decision: { outcome: "manual_review" }
    })
  });

  const result = await service.upsertCeoPersonsForCompany(state, state.entries[0]);

  assert.equal(result.changed, false);
  assert.equal(result.identityReviews[0].code, "IDENTITY_MANUAL_REVIEW_REQUIRED");
  assert.equal(state.entries.some((entry) => entry.type === "人物"), false);
});

test("CEO person resolution enriches a proven existing person without creating another entry", async () => {
  const existing = {
    id: "person_1",
    type: "人物",
    title: "张伟",
    status: "已发布",
    personProfile: { currentCompanies: [], companyRelations: [] },
    personFacts: [],
    evidence: [],
    sections: {}
  };
  const state = { entries: [company(), existing] };
  const service = createPersonCeoIngestService({
    resolveEntityBeforeCreate: async () => ({
      ok: true,
      allowCreate: false,
      matchedIdentityId: "identity_1",
      candidates: [{
        identityId: "identity_1",
        canonicalResourceType: "wiki_entry",
        canonicalResourceId: "person_1"
      }],
      decision: { outcome: "matched" }
    })
  });

  const result = await service.upsertCeoPersonsForCompany(state, state.entries[0]);

  assert.equal(result.changed, true);
  assert.equal(result.identityReviews.length, 0);
  assert.equal(state.entries.filter((entry) => entry.type === "人物").length, 1);
  assert.deepEqual(
    state.entries.find((entry) => entry.id === "person_1").personProfile.currentCompanies,
    ["星辰科技"]
  );
});
