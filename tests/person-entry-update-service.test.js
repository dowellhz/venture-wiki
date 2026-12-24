const assert = require("node:assert/strict");
const test = require("node:test");
const { createPersonEntryUpdateService } = require("../person/services/person-entry-update-service.js");

test("person entry update service applies source candidates and clears company intro", () => {
  const service = createPersonEntryUpdateService({
    now: () => "2026-06-27T00:00:00.000Z",
    id: (prefix) => `${prefix}_stable`
  });
  const entry = {
    id: "person_1",
    type: "人物",
    title: "张三",
    companyIntro: "旧公司介绍",
    personProfile: { dataStatus: "seeded" }
  };

  service.applyPersonSourceCandidates(entry, {
    evidence: [{
      id: "evidence_1",
      sourceType: "manual",
      sourceName: "人工来源",
      title: "人物资料",
      excerpt: "张三是投资人。"
    }],
    facts: [{
      id: "fact_1",
      personId: "person_1",
      factType: "profile",
      status: "accepted",
      value: { text: "张三是投资人。" },
      evidenceIds: ["evidence_1"]
    }]
  }, { id: "job_1", mode: "manual_text", status: "candidate_ready" });

  assert.equal(entry.companyIntro, "");
  assert.equal(entry.personProfile.dataStatus, "enriched");
  assert.equal(entry.personEnrichmentJobs[0].id, "job_1");
  assert.equal(entry.updatedAt, "2026-06-27T00:00:00.000Z");
});

test("person entry update service marks thin CEO enrichment as low coverage", () => {
  const service = createPersonEntryUpdateService({
    now: () => "2026-06-27T00:00:00.000Z",
    id: (prefix) => `${prefix}_stable`
  });
  const person = {
    id: "person_1",
    type: "人物",
    title: "程国锋",
    personProfile: { dataStatus: "seeded" },
    sections: {}
  };

  const entry = service.applyPersonCeoEnrichmentResult(person, {
    evidence: [{ id: "evidence_1", sourceType: "media", sourceName: "新闻", title: "新闻" }],
    facts: [{
      id: "fact_1",
      personId: "person_1",
      factType: "current_role",
      status: "accepted",
      value: { organization: "浩博医药", role: "联合创始人兼 CEO" },
      evidenceIds: ["evidence_1"]
    }],
    skipped: [],
    conflicted: []
  }, {
    payload: { jobId: "job_1", mode: "ceo_profile_refresh" },
    usablePages: [{ url: "https://example.com" }]
  });

  assert.equal(entry.personProfile.coverageStatus, "low_coverage");
  assert.equal(entry.personProfile.lowCoverage, true);
  assert.equal(entry.personEnrichmentJobs[0].status, "low_coverage");
  assert.equal(entry.personEnrichmentJobs[0].result.lowCoverage, true);
});
