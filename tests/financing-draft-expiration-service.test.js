"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFinancingDraftExpirationService
} = require("../radar-company/financing-draft-expiration-service.js");

const NOW = "2026-08-14T00:00:00.000Z";

test("financing draft expiration archives stale drafts and preserves content", async () => {
  const writes = [];
  const audits = [];
  const service = createFinancingDraftExpirationService({
    readFinancingRadarDrafts: async () => [{
      id: "draft_old",
      title: "旧融资公司",
      type: "公司",
      status: "blocked",
      qualityProfile: "financing_radar",
      createdAt: "2026-08-01T00:00:00.000Z",
      draftRevision: "old-revision",
      companyIntro: "保留的公司正文",
      sourceIds: ["source_1"]
    }, {
      id: "draft_fresh",
      title: "新融资公司",
      type: "公司",
      qualityProfile: "financing_radar",
      createdAt: "2026-08-12T00:00:00.000Z"
    }],
    archiveDraftRecord: async (request) => {
      writes.push(request);
      return { ok: true };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => NOW
  });

  const result = await service.archiveExpiredDrafts({ draftPublicationMaxAgeDays: 7 });

  assert.equal(result.ok, true);
  assert.deepEqual({
    scanned: result.scanned,
    archived: result.archived,
    retained: result.retained,
    failed: result.failed
  }, { scanned: 2, archived: 1, retained: 1, failed: 0 });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].expectedDraftRevision, "old-revision");
  assert.equal(writes[0].archiveReason, "financing-publication-window-expired");
  assert.equal(writes[0].patch.publicationDisposition, "expired");
  assert.equal(Object.hasOwn(writes[0].patch, "companyIntro"), false);
  assert.equal(Object.hasOwn(writes[0].patch, "sourceIds"), false);
  assert.equal(audits[0].type, "draft.publication.expired");
});

test("financing draft expiration fails closed when persistence is unavailable", async () => {
  const service = createFinancingDraftExpirationService({
    readFinancingRadarDrafts: async () => []
  });

  const result = await service.archiveExpiredDrafts({ draftPublicationMaxAgeDays: 7 });

  assert.equal(result.ok, false);
  assert.match(result.error, /写入能力不可用/);
});

test("reconciles expired drafts across candidate stages under a lease", async () => {
  const candidates = [
    { id: "terminal", autoIngestDraftId: "expired", workflow: { stage: "terminal_failed", outcome: "failed" } },
    { id: "review", autoIngestDraftId: "other", workflow: { stage: "manual_review", outcome: "blocked" } },
    { id: "busy", autoIngestDraftId: "expired" }
  ];
  const releases = [];
  const service = createFinancingDraftExpirationService({
    archiveDraftRecord: async () => assert.fail("historical drafts must not be rewritten"),
    listExpiredDraftRadarCandidates: async (reasons, limit) => {
      assert.deepEqual(reasons, ["draft-review-retention-expired", "financing-publication-window-expired"]);
      assert.equal(limit, 25);
      return candidates;
    },
    readDraftById: async id => ({
      id, type: "公司", lifecycleStatus: "已归档",
      archiveReason: id === "expired" ? "draft-review-retention-expired" : "other"
    }),
    workCoordinator: {
      isDurable: () => true,
      claimCandidate: async (candidate, purpose) => {
        assert.equal(purpose, "archive_expired_draft_candidate");
        return { ok: true, claimed: candidate.id !== "busy", claim: { candidate } };
      },
      releaseCandidate: async (claim, result) => {
        releases.push({ id: claim.candidate.id, ...result });
        return { ok: true };
      }
    },
    now: () => NOW
  });
  const outcome = await service.archiveExpiredDrafts();
  assert.equal(outcome.candidatesArchived, 1);
  assert.equal(releases[0].candidatePatch.workflow.outcome, "archived");
  assert.equal(releases[0].candidatePatch.autoIngestStatus, "suppressed");
  assert.equal(releases[0].checkpoint.expiredDraft.draftId, "expired");
  assert.equal(releases[1].candidatePatch, null);
  assert.equal(releases.length, 2);
});
