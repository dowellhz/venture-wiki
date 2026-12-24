"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildPersonCeoEnrichmentSignature,
  shouldSkipPersonCeoEnrichment
} = require("../person/ceo/person-ceo-enrichment-freshness-service.js");
const {
  enqueuePersonCeoEnrichmentJobs
} = require("../person/ceo/person-ceo-enrichment-queue.js");

function buildRecords() {
  const company = {
    id: "company_1",
    type: "公司",
    title: "示例科技",
    sections: { CEO: "张三" },
    fieldEvidence: [{ fieldKey: "CEO", sources: [{ sourceId: "source_1" }] }]
  };
  const person = {
    id: "person_1",
    type: "人物",
    title: "张三",
    personFacts: [{ id: "f1" }, { id: "f2" }, { id: "f3" }],
    evidence: [{ id: "e1" }],
    personProfile: {
      dataStatus: "published",
      coverageStatus: "published",
      enrichmentUpdatedAt: "2026-08-03T00:00:00.000Z"
    }
  };
  return { company, person };
}

test("fresh sufficient CEO profile skips duplicate search until relevant evidence changes", async () => {
  const { company, person } = buildRecords();
  const signature = buildPersonCeoEnrichmentSignature(person, company);
  person.personProfile.ceoEnrichmentSignature = signature.signature;
  person.personProfile.relevantSourceRevision = signature.relevantSourceRevision;

  assert.equal(shouldSkipPersonCeoEnrichment(person, signature, {
    nowMs: Date.parse("2026-08-04T00:00:00.000Z")
  }).skip, true);

  const audits = [];
  let queued = 0;
  const jobs = await enqueuePersonCeoEnrichmentJobs({
    persons: [person],
    company,
    nowMs: Date.parse("2026-08-04T00:00:00.000Z"),
    enqueuePersistedJob: async () => { queued += 1; return { ok: true }; },
    appendAuditEvent: async (...args) => audits.push(args)
  });
  assert.deepEqual(jobs, []);
  assert.equal(queued, 0);
  assert.equal(audits[0][0], "person.ceo_enrichment.skipped_fresh");

  const changedCompany = {
    ...company,
    fieldEvidence: [{ fieldKey: "CEO", sources: [{ sourceId: "source_2" }] }]
  };
  const changedSignature = buildPersonCeoEnrichmentSignature(person, changedCompany);
  const decision = shouldSkipPersonCeoEnrichment(person, changedSignature, {
    nowMs: Date.parse("2026-08-04T00:00:00.000Z")
  });
  assert.equal(decision.skip, false);
  assert.equal(decision.reason, "relevant_revision_changed");
});
