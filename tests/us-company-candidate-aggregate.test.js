"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  CANDIDATE_COMMAND,
  applyUsCompanyCandidateCommand
} = require("../us-company/candidate-aggregate.js");

const now = "2026-08-12T06:00:00.000Z";

test("US candidate aggregate increments revision and projects legacy status", () => {
  const result = applyUsCompanyCandidateCommand({ id: "c1", status: "enriched", workflowRevision: 2 }, {
    type: CANDIDATE_COMMAND.LINK_EXISTING,
    entryId: "us_1",
    entryTitle: "Acme",
    actor: "tester"
  }, { now });
  assert.equal(result.ok, true);
  assert.equal(result.candidate.status, "linked_existing");
  assert.equal(result.candidate.linkedEntryId, "us_1");
  assert.equal(result.candidate.workflowRevision, 3);
  assert.deepEqual(result.candidate.workflowEvents[0], {
    type: "link_existing", at: now, actor: "tester", revision: 3
  });
});

test("US candidate aggregate confirms a proposed existing-company match", () => {
  const result = applyUsCompanyCandidateCommand({
    id: "c1",
    status: "enriched",
    matchStatus: "linked_existing_candidate",
    linkedEntryId: "us_1"
  }, {
    type: CANDIDATE_COMMAND.LINK_EXISTING,
    entryId: "us_1",
    entryTitle: "Acme",
    actor: "reviewer"
  }, { now });
  assert.equal(result.ok, true);
  assert.equal(result.candidate.status, "linked_existing");
  assert.equal(result.candidate.matchStatus, "linked_existing");
});

test("US candidate aggregate refuses to regress completed candidates", () => {
  const published = { id: "c1", status: "published_new", publishedUsCompanyId: "us_1" };
  const archived = applyUsCompanyCandidateCommand(published, { type: CANDIDATE_COMMAND.ARCHIVE_LOW_CONFIDENCE }, { now });
  const failed = applyUsCompanyCandidateCommand(published, { type: CANDIDATE_COMMAND.FAIL_PUBLISH }, { now });
  assert.equal(archived.ok, false);
  assert.equal(failed.ok, false);
  assert.equal(archived.code, "US_CANDIDATE_TRANSITION_REJECTED");
});

test("US candidate aggregate restores China-company false positives explicitly", () => {
  const result = applyUsCompanyCandidateCommand({
    id: "c1",
    status: "archived_china_company",
    archiveReason: "高置信度确认为中国公司"
  }, { type: CANDIDATE_COMMAND.RESTORE_CHINA_ARCHIVE, actor: "reviewer" }, { now });
  assert.equal(result.ok, true);
  assert.equal(result.candidate.status, "enriched");
  assert.equal(result.candidate.chinaCompanyReviewStatus, "false_positive");
  assert.equal(result.candidate.archiveReason, "");
});

test("US candidate aggregate rejects a link that conflicts with an existing association", () => {
  const result = applyUsCompanyCandidateCommand({
    id: "mixed",
    status: "enriched",
    existingCompanyId: "us_simile",
    existingCompanyTitle: "Simile",
    nameEn: "Simile"
  }, {
    type: CANDIDATE_COMMAND.LINK_EXISTING,
    entryId: "us_antares",
    entryTitle: "Antares"
  }, { now });

  assert.equal(result.ok, false);
  assert.equal(result.code, "US_CANDIDATE_ENTITY_ID_CONFLICT");
});

test("US candidate aggregate resets conflicting associations while retaining review history", () => {
  const result = applyUsCompanyCandidateCommand({
    id: "mixed",
    nameEn: "Simile",
    status: "entity_review_required",
    entityReviewStatus: "required",
    linkedEntryId: "us_antares",
    publishedUsCompanyId: "us_simile",
    entityIdentityConflict: {
      code: "conflicting_company_ids",
      ids: ["us_antares", "us_simile"]
    },
    entityReviewCheckpoint: {
      createdAt: "2026-08-12T05:00:00.000Z",
      conflictCode: "conflicting_company_ids",
      candidateSnapshot: { candidateId: "mixed" }
    },
    sourceUrls: ["https://example.com/roundup"]
  }, {
    type: CANDIDATE_COMMAND.RESET_ENTITY_IDENTITY,
    actor: "reviewer"
  }, { now });

  assert.equal(result.ok, true);
  assert.equal(result.candidate.status, "enrichment_pending");
  assert.equal(result.candidate.linkedEntryId, "");
  assert.equal(result.candidate.publishedUsCompanyId, "");
  assert.deepEqual(result.candidate.sourceUrls, ["https://example.com/roundup"]);
  assert.equal(result.candidate.resolvedEntityIdentityConflicts[0].resolvedBy, "reviewer");
  assert.equal(result.candidate.entityReviewCheckpoints[0].resolvedBy, "reviewer");
  assert.equal(result.candidate.entityReviewCheckpoint, null);
});
