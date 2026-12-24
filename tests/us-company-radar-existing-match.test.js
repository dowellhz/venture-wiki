const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyRadarAdminService } = require("../us-company/admin-service.js");
const { applyExistingCompanyMatch, findUsCandidateExistingCompanyMatches } = require("../us-company/existing-company-match-service.js");

function createPassthroughComplexProfileService() {
  return {
    enhanceCandidateProfile: async (candidate) => ({
      ...candidate,
      sections: {
        ...(candidate.sections || {}),
        公司简介: candidate.sections?.公司简介 || candidate.oneLinerZh || candidate.descriptionZh || `${candidate.nameEn || candidate.companyName || "US 公司"} 复杂详情。`
      }
    })
  };
}

test("existing company matcher links by exact website domain", () => {
  const entries = [{
    id: "entry_1",
    type: "公司",
    title: "Acme AI 中文条目",
    website: "https://www.acmeai.com"
  }];
  const matches = findUsCandidateExistingCompanyMatches({ nameEn: "Acme AI", website: "https://acmeai.com" }, entries);
  assert.equal(matches[0].entryId, "entry_1");
  assert.equal(matches[0].domainMatched, true);
  const candidate = applyExistingCompanyMatch({ nameEn: "Acme AI", website: "https://acmeai.com" }, entries);
  assert.equal(candidate.matchStatus, "linked_existing_candidate");
  assert.equal(candidate.linkedEntryId, "entry_1");
});

test("admin enrichment records existing company match candidates", async () => {
  let savedState = {
    entries: [{
      id: "entry_1",
      type: "公司",
      title: "Acme AI 中文条目",
      website: "https://acmeai.com"
    }],
    usCompanyRadar: {
      candidates: [{ id: "candidate_1", nameEn: "Acme AI", status: "discovered" }],
      runs: []
    }
  };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      savedState = next;
    },
    appendAuditEvent: async () => {},
    profileService: createPassthroughComplexProfileService(),
    postgresWikiStore: {
      readUsCompanyRecords: async () => [{
        id: "us_acme",
        type: "US公司",
        title: "Acme AI 中文条目",
        website: "https://acmeai.com"
      }]
    },
    enrichmentService: {
      enrichCandidate: async (candidate) => ({
        ...candidate,
        status: "enriched",
        enrichmentStatus: "succeeded",
        website: "https://acmeai.com",
        confidence: 0.8
      })
    }
  });
  const result = await service.runAction({ action: "enrich-candidate", candidateId: "candidate_1" });
  assert.equal(result.ok, true);
  assert.equal(result.candidates[0].matchStatus, "linked_existing_candidate");
  assert.equal(result.candidates[0].linkedEntryId, "us_acme");
});

test("admin can confirm an existing company link without changing entries", async () => {
  let savedState = {
    entries: [{ id: "entry_1", type: "公司", title: "Acme AI 中文条目" }],
    usCompanyRadar: {
      candidates: [{
        id: "candidate_1",
        nameEn: "Acme AI",
        status: "enriched",
        matchStatus: "linked_existing_candidate",
        linkedEntryId: "entry_1",
        linkedEntryTitle: "Acme AI 中文条目",
        matchCandidates: [{ entryId: "entry_1", entryTitle: "Acme AI 中文条目", score: 0.97 }]
      }],
      runs: []
    }
  };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      savedState = next;
    },
    appendAuditEvent: async () => {}
  });
  const result = await service.runAction({ action: "confirm-link-existing", candidateId: "candidate_1" });
  assert.equal(result.ok, true);
  assert.equal(result.candidates[0].status, "linked_existing");
  assert.equal(result.candidates[0].matchStatus, "linked_existing");
  assert.equal(result.candidates[0].linkedEntryId, "entry_1");
  assert.equal(savedState.entries.length, 1);
});

test("admin enrichment keeps existing company match for manual confirmation", async () => {
  let savedState = {
    entries: [{ id: "entry_1", type: "公司", title: "Acme AI 中文条目", website: "https://acmeai.com" }],
    usCompanyRadar: {
      config: { autoLinkEnabled: "1", autoLinkMinConfidence: "0.9" },
      candidates: [{ id: "candidate_1", nameEn: "Acme AI", status: "discovered" }],
      runs: []
    }
  };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      savedState = next;
    },
    appendAuditEvent: async () => {},
    profileService: createPassthroughComplexProfileService(),
    postgresWikiStore: {
      readUsCompanyRecords: async () => [{
        id: "us_acme",
        type: "US公司",
        title: "Acme AI 中文条目",
        website: "https://acmeai.com"
      }]
    },
    enrichmentService: {
      enrichCandidate: async (candidate) => ({
        ...candidate,
        status: "enriched",
        enrichmentStatus: "succeeded",
        website: "https://acmeai.com",
        confidence: 0.82
      })
    }
  });
  const result = await service.runAction({ action: "enrich-candidate", candidateId: "candidate_1" });
  assert.equal(result.ok, true);
  assert.equal(result.candidates[0].status, "enriched");
  assert.equal(result.candidates[0].matchStatus, "linked_existing_candidate");
  assert.equal(result.candidates[0].linkedEntryId, "us_acme");
});
