"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createUsCompanyEvidenceArchiveService } = require("../us-company/evidence-archive-service.js");
const { CANDIDATE_COMMAND } = require("../us-company/candidate-aggregate.js");
const { Result } = require("../shared/result.js");

const config = { enabled: "1", autoArchiveInsufficientEvidenceEnabled: "1", lookbackDays: "14", lowConfidenceRetentionDays: "3" };
const now = Date.parse("2026-11-25T09:00:00Z");
const held = {
  status: "evidence_pending",
  firstSeenAt: "2026-10-01T00:00:00Z",
  evidenceRetryExhaustedAt: "2026-10-19T00:00:00Z"
};

test("evidence archive chooses the oldest due candidates, caps writes and records revision conflicts", async () => {
  const candidates = Array.from({ length: 27 }, (_, index) => ({ ...held, id: String(index).padStart(2, "0") })).reverse();
  candidates.push(
    { ...held, id: "review", entityReviewStatus: "required" },
    { ...held, id: "new-evidence", evidenceRefresh: { sourceUrl: "https://example.test/new" } },
    { ...held, id: "new-hold", evidenceRetryExhaustedAt: "2026-11-24T00:00:00Z" },
    { ...held, id: "older", evidenceRetryExhaustedAt: "2026-10-18T00:00:00Z" }
  );
  const calls = [];
  const audits = [];
  const service = createUsCompanyEvidenceArchiveService({
    readInput: async () => ({ config, candidates }),
    executeCommand: async (id, command) => {
      assert.equal(command.type, CANDIDATE_COMMAND.ARCHIVE_EXPIRED_EVIDENCE);
      calls.push(id);
      return id === "00" ? Result.fail("Concurrent candidate update", { code: "US_CANDIDATE_REVISION_CONFLICT" }) : Result.ok();
    },
    audit: { record: async (...args) => audits.push(args) },
    now: () => now
  });
  const result = await service.archiveExpiredEvidence();

  assert.deepEqual(calls, ["older", ...Array.from({ length: 24 }, (_, index) => String(index).padStart(2, "0"))]);
  assert.deepEqual(result, { ok: true, archived: 24, skipped: 1 });
  assert.deepEqual(audits, [["us_company.radar.evidence_expired", { archived: 24, skipped: 1 }]]);
});

test("evidence archive honors its flags and stops on a persistence failure", async () => {
  let enabled = "0";
  let attempts = 0;
  const service = createUsCompanyEvidenceArchiveService({
    readInput: async () => ({ config: { ...config, enabled }, candidates: [{ ...held, id: "one" }, { ...held, id: "two" }] }),
    executeCommand: async () => {
      attempts += 1;
      return Result.fail("Unavailable", { code: "DATABASE_UNAVAILABLE", retryable: true });
    },
    audit: { record: async () => assert.fail("Must not audit a failed archive") },
    now: () => now
  });
  assert.equal((await service.archiveExpiredEvidence()).archived, 0);
  assert.equal(attempts, 0);
  enabled = "1";
  await assert.rejects(service.archiveExpiredEvidence(), { code: "DATABASE_UNAVAILABLE", retryable: true });
  assert.equal(attempts, 1);
});
