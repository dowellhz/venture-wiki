"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { createEntryUpdatedEvent } = require("../../../entry/entry-updated-event.js");

function createPostgresReportEntryCommandStore({
  withClient,
  prepareEntryForStorage,
  upsertEntryWithClient,
  upsertIndustryReportWithClient,
  recordEntryVersionWithClient,
  appendOutboxEventWithClient,
  appendAuditEventWithClient,
  updateIndustryReportReferenceWithClient,
  writeDraftRecord = null,
  commitApprovedDraft = null
} = {}) {
  async function commitWeeklyFinancingBriefPublication({ draft, entry, publicationEvent } = {}) {
    if (!draft?.id || !entry?.id) return Result.fail("Weekly financing draft and entry required");
    if (entry.type !== "速递") return Result.fail("Weekly financing brief entry required");
    if (typeof writeDraftRecord !== "function" || typeof commitApprovedDraft !== "function") {
      return Result.fail("Weekly financing publication boundary unavailable");
    }
    const retained = await writeDraftRecord(draft);
    if (!retained?.ok) return Result.fail(retained?.error || "Failed to retain weekly financing brief draft");
    const published = await commitApprovedDraft({
      draftId: draft.id,
      entry,
      publicationEvent
    });
    if (!published?.ok) {
      return Result.fail(published?.error || "Failed to publish weekly financing brief", {
        draftRetained: true,
        draftId: draft.id
      });
    }
    return published;
  }

  async function commitMarkdownReportLayoutRepair({
    entry = null,
    nextEntry = null,
    actor = "系统修复",
    reason = "规范化 Markdown 报告公式和参考来源布局"
  } = {}) {
    const entryId = String(entry?.id || "").trim();
    if (!entryId || nextEntry?.id !== entryId) return Result.fail("matching entry and nextEntry required");
    if (!isReportEntry(entry) || !isReportEntry(nextEntry)) return Result.fail("Markdown report entry required");
    if (!Number.isSafeInteger(Number(entry.entryRevision))) return Result.fail("Entry revision required");
    return withClient((client) => withTransaction(client, async (tx, { rollback }) => {
      const locked = await tx.query(
        "SELECT revision FROM wiki_entries WHERE id = $1 LIMIT 1 FOR UPDATE",
        [entryId]
      );
      if (!locked.rows?.length) return rollback(Result.fail("Entry not found", { code: "ENTRY_NOT_FOUND" }));
      const actualRevision = Number(locked.rows[0].revision || 0);
      const expectedRevision = Number(entry.entryRevision);
      if (actualRevision !== expectedRevision) {
        return rollback(Result.fail("Entry revision conflict", {
          code: "ENTRY_REVISION_CONFLICT",
          expectedRevision,
          actualRevision,
          staleWriteRejected: true
        }));
      }
      const prepared = await prepareEntryForStorage(nextEntry);
      const version = await recordEntryVersionWithClient(tx, {
        entry,
        actor,
        reason: `${reason}前快照`,
        source: "markdown_report_layout_repair"
      });
      if (!version?.ok) return rollback(Result.fail(version?.error || "Entry version write failed"));
      const versionedEntry = {
        ...prepared.entry,
        currentVersionId: version.id,
        currentVersionNo: version.versionNo
      };
      const revision = await upsertEntryWithClient(tx, versionedEntry);
      if (prepared.industryReport) await upsertIndustryReportWithClient(tx, prepared.industryReport);
      await appendOutboxEventWithClient(tx, createEntryUpdatedEvent({
        entry: versionedEntry,
        aggregateRevision: revision,
        actor,
        reason: "markdown_report_layout_repair",
        changedFields: ["companyIntro", "reportQualityProfile"],
        correlationId: `layout-repair:${entryId}`
      }));
      await appendAuditEventWithClient(tx, {
        id: `audit-markdown-layout-repair:${entryId}:revision-${revision}`,
        type: "industry.report.markdown_layout_repaired",
        at: nextEntry.updatedAt || new Date().toISOString(),
        detail: {
          actor,
          entryId,
          title: nextEntry.title || "",
          beforeLength: String(entry.companyIntro || "").length,
          afterLength: String(nextEntry.companyIntro || "").length,
          versionId: version.id || ""
        }
      });
      return Result.ok({ entryId, entry: nextEntry, revision, versionId: version.id || "" });
    })).catch((error) => Result.fail(error, { entryId }));
  }

  async function commitIndustryReportReferenceRepair({
    entryId = "",
    reportId = "",
    ref = "",
    bytes = 0,
    preview = "",
    actor = "系统修复"
  } = {}) {
    const id = String(entryId || "").trim();
    const safeReportId = String(reportId || "").trim();
    const safeRef = String(ref || "").trim();
    const safeBytes = Number(bytes || 0);
    if (!id || !safeReportId || !safeRef || !Number.isSafeInteger(safeBytes) || safeBytes < 1) {
      return Result.fail("complete industry report reference repair required");
    }
    if (typeof updateIndustryReportReferenceWithClient !== "function") {
      return Result.fail("industry report reference repair boundary unavailable");
    }
    return withClient((client) => withTransaction(client, async (tx, { rollback }) => {
      const current = await tx.query(
        "SELECT data FROM wiki_entries WHERE id = $1 LIMIT 1 FOR UPDATE",
        [id]
      );
      const entry = current.rows?.[0]?.data || null;
      if (!entry) {
        return rollback(Result.fail("industry report reference target not found", {
          code: "INDUSTRY_REPORT_REFERENCE_TARGET_NOT_FOUND",
          entryId: id
        }));
      }
      const reportUpdated = await updateIndustryReportReferenceWithClient(tx, {
        entryId: id,
        reportId: safeReportId,
        ref: safeRef,
        bytes: safeBytes,
        preview
      });
      if (reportUpdated < 1) {
        return rollback(Result.fail("industry report reference target not found", {
          code: "INDUSTRY_REPORT_REFERENCE_TARGET_NOT_FOUND",
          entryId: id
        }));
      }
      const nextEntry = {
        ...entry,
        id,
        industryReportId: safeReportId,
        companyIntroBytes: safeBytes,
        companyIntroPreview: String(preview || ""),
        updatedAt: new Date().toISOString()
      };
      const revision = await upsertEntryWithClient(tx, nextEntry);
      await appendOutboxEventWithClient(tx, createEntryUpdatedEvent({
        entry: nextEntry,
        aggregateRevision: revision,
        actor,
        reason: "industry_report_reference_repair",
        changedFields: ["industryReportId", "companyIntroBytes", "companyIntroPreview"],
        correlationId: `report-reference-repair:${id}`
      }));
      await appendAuditEventWithClient(tx, {
        id: `audit-report-reference-repair:${id}:revision-${revision}`,
        type: "industry.report.reference_repaired",
        at: nextEntry.updatedAt,
        detail: { actor, entryId: id, reportId: safeReportId, ref: safeRef, bytes: safeBytes }
      });
      return Result.ok({ entryId: id, reportId: safeReportId, ref: safeRef, bytes: safeBytes, revision });
    })).catch((error) => Result.fail(error, { entryId: id }));
  }

  return {
    commitMarkdownReportLayoutRepair,
    commitIndustryReportReferenceRepair,
    commitWeeklyFinancingBriefPublication
  };
}

function isReportEntry(entry = {}) {
  return ["行业", "速递"].includes(String(entry.type || "").trim())
    && ["", "markdown"].includes(String(entry.renderMode || "").trim());
}

module.exports = { createPostgresReportEntryCommandStore };
