"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { CANDIDATE_COMMAND } = require("../us-company/candidate-aggregate.js");
const { createUsCompanyCandidateCommandService } = require("../us-company/candidate-command-service.js");
const { createUsCompanyCandidateRepository } = require("../us-company/candidate-repository.js");
const { createUsCompanyCandidateSnapshotRepository } = require("../us-company/candidate-snapshot-repository.js");

test("US candidate command service persists through a revision-aware repository", async () => {
  let radar = { candidates: [{ id: "c1", status: "enriched", workflowRevision: 0 }] };
  const audits = [];
  const repository = createUsCompanyCandidateSnapshotRepository({
    readRadarState: async () => radar,
    writeRadarState: async (next) => { radar = next; }
  });
  const service = createUsCompanyCandidateCommandService({
    repository,
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    now: () => "2026-08-12T06:00:00.000Z"
  });
  const result = await service.execute("c1", {
    type: CANDIDATE_COMMAND.ARCHIVE_LOW_CONFIDENCE,
    actor: "tester",
    reason: "stale"
  });
  assert.equal(result.ok, true);
  assert.equal(radar.candidates[0].workflowRevision, 1);
  assert.equal(radar.candidates[0].archiveReason, "stale");
  assert.equal(audits[0].type, "us_company.candidate.command");
});

test("US candidate snapshot repository rejects stale revisions and retains current data", async () => {
  let radar = { candidates: [{ id: "c1", status: "enriched", workflowRevision: 2 }] };
  const repository = createUsCompanyCandidateSnapshotRepository({
    readRadarState: async () => radar,
    writeRadarState: async (next) => { radar = next; }
  });
  const result = await repository.save({ id: "c1", status: "archived_low_confidence", workflowRevision: 2 }, {
    expectedRevision: 1
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "US_CANDIDATE_REVISION_CONFLICT");
  assert.equal(radar.candidates[0].status, "enriched");
});

test("US candidate snapshot repository can seed a publish checkpoint for a new discovery", async () => {
  let radar = { candidates: [] };
  const repository = createUsCompanyCandidateSnapshotRepository({
    readRadarState: async () => radar,
    writeRadarState: async (next) => { radar = next; }
  });

  const result = await repository.save({
    id: "new-candidate",
    ingestStatus: "running",
    workflowRevision: 1
  }, { expectedRevision: 0, allowCreate: true });

  assert.equal(result.ok, true);
  assert.equal(radar.candidates[0].id, "new-candidate");
  assert.equal(radar.candidates[0].workflowRevision, 1);
});

test("US candidate repository fails closed when authoritative storage lacks candidate ports", async () => {
  let snapshotReads = 0;
  const repository = createUsCompanyCandidateRepository({
    candidateStore: { isEnabled: () => true },
    fallbackRepository: {
      findById: async () => { snapshotReads += 1; return { id: "c1" }; },
      save: async () => { throw new Error("snapshot should not be written"); }
    },
    allowSnapshotFallback: false
  });
  const service = createUsCompanyCandidateCommandService({ repository });

  const result = await service.execute("c1", { type: CANDIDATE_COMMAND.ARCHIVE_LOW_CONFIDENCE });

  assert.equal(result.ok, false);
  assert.equal(result.code, "US_CANDIDATE_REPOSITORY_UNAVAILABLE");
  assert.equal(result.retryable, false);
  assert.equal(snapshotReads, 0);
});

test("US candidate repository keeps snapshot compatibility in explicit local mode", async () => {
  const candidate = { id: "c1" };
  const fallbackRepository = {
    findById: async () => candidate,
    save: async () => ({ ok: true, candidate })
  };
  const repository = createUsCompanyCandidateRepository({
    candidateStore: null,
    fallbackRepository,
    allowSnapshotFallback: true
  });

  assert.equal(await repository.findById("c1"), candidate);
});
