"use strict";

const { Result } = require("../shared/result.js");
const { DRAFT_STATES } = require("./entry-state-machine.js");
const {
  DRAFT_REVIEW_RETENTION_EXPIRED_REASON,
  evaluateDraftReviewRetention
} = require("./draft-review-retention-policy.js");

function createStaleDraftArchivalService({
  readDraftArchivalCandidates = async () => [],
  archiveDraftRecord,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  async function archiveExpiredDrafts(config = {}) {
    if (typeof archiveDraftRecord !== "function") return Result.fail("草稿归档写入能力不可用");
    const drafts = await readDraftArchivalCandidates(boundedLimit(config.maxPerRun));
    const summary = { scanned: drafts.length, archived: 0, retained: 0, failed: 0 };
    for (const draft of drafts) {
      const retention = evaluateDraftReviewRetention(draft, {
        draftReviewRetentionDays: config.maxAgeDays,
        now
      });
      if (!retention.expired) {
        summary.retained += 1;
        continue;
      }
      const result = await archiveDraft(draft, retention);
      if (result.ok && result.skipped) summary.retained += 1;
      else if (result.ok) summary.archived += 1;
      else summary.failed += 1;
    }
    return Result.ok(summary);
  }

  async function archiveDraft(draft, retention) {
    const timestamp = normalizeNow(now);
    const reviewRetention = {
        referenceAt: retention.referenceAt,
        expiresAt: retention.expiresAt,
        maxAgeDays: retention.maxAgeDays,
        evaluatedAt: timestamp,
        reason: retention.reason
    };
    const write = await archiveDraftRecord({
      draftId: draft.id,
      expectedDraftRevision: draft.draftRevision,
      archivedAt: timestamp,
      archiveReason: DRAFT_REVIEW_RETENTION_EXPIRED_REASON,
      patch: { reviewRetention }
    });
    if (write?.ok === false) return Result.fail(write.error || "草稿归档失败");
    if (write?.skipped) return Result.ok({ skipped: true });
    const archived = write?.draft || {
      ...draft,
      lifecycleStatus: DRAFT_STATES.ARCHIVED,
      archivedAt: timestamp,
      archiveReason: DRAFT_REVIEW_RETENTION_EXPIRED_REASON,
      reviewRetention
    };
    await appendAuditEvent("draft.review_retention.expired", {
      actor: "待办时效治理",
      draftId: archived.id,
      title: archived.title || "",
      referenceAt: retention.referenceAt,
      expiresAt: retention.expiresAt,
      maxAgeDays: retention.maxAgeDays,
      reason: retention.reason
    });
    return Result.ok({ draft: archived });
  }

  return { archiveExpiredDrafts };
}

function boundedLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 500;
  return Math.max(1, Math.min(1000, Math.floor(parsed)));
}

function normalizeNow(now) {
  const value = typeof now === "function" ? now() : now;
  const parsed = value instanceof Date ? value : new Date(value || Date.now());
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();
}

module.exports = { createStaleDraftArchivalService };
