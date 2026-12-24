"use strict";

const { Result } = require("../../../shared/result.js");
const { rollback, withTransaction } = require("../../../shared/unit-of-work.js");
const { createEntryUpdatedEvent } = require("../../../entry/entry-updated-event.js");
const {
  COMMAND_FIELDS,
  mergeInvestmentField,
  normalizeExpectedRevision
} = require("./postgres-company-entry-command-utils.js");

function createPostgresCompanyVersionedCommandStore(deps = {}) {
  return Object.freeze({
    applyCompanyDirectoryClassification: createDirectoryClassificationCommand(deps),
    updateCompanyProfileIsolation: createProfileIsolationCommand(deps),
    commitCompanyFundingParticipantRepair: createFundingParticipantRepairCommand(deps),
    commitCompanyProfileV2Backfill: createProfileV2BackfillCommand(deps)
  });
}

function createDirectoryClassificationCommand(deps) {
  const {
    withClient, prepareEntryForStorage, upsertEntryWithClient,
    recordEntryVersionWithClient, appendOutboxEventWithClient, appendAuditEventWithClient
  } = deps;
  return async function applyCompanyDirectoryClassification(payload = {}) {
    const classification = payload.classification;
    if (!classification?.categories?.length) return Result.fail("classification required");
    const entryId = String(payload.entryId || "").trim();
    const expectedRevision = normalizeExpectedRevision(payload.expectedRevision);
    if (!entryId) return Result.fail("entryId required");
    if (expectedRevision === null) return Result.fail("Entry revision required");
    if (![recordEntryVersionWithClient, appendOutboxEventWithClient, appendAuditEventWithClient]
      .every((value) => typeof value === "function")) {
      return Result.fail("Company directory classification boundary unavailable");
    }
    const actor = String(payload.actor || "公司目录分类");
    const reason = String(payload.reason || "应用公司目录权威分类");
    const source = String(payload.source || "company_directory_classification");
    return withClient((client) => withTransaction(client, async (tx, { rollback: rollbackTx }) => {
      const locked = await lockEntry(tx, entryId);
      const current = locked.rows?.[0]?.data;
      if (!current) return rollbackTx(Result.fail("Entry not found", { code: "ENTRY_NOT_FOUND" }));
      if (current.type !== "公司") return rollbackTx(Result.fail("Company entry required"));
      const actualRevision = Number(locked.rows[0].revision || 0);
      const conflict = revisionConflict(expectedRevision, actualRevision);
      if (conflict) return rollbackTx(conflict);
      const version = await recordEntryVersionWithClient(tx, {
        entry: { ...current, entryRevision: actualRevision }, actor, reason: `${reason}前快照`, source
      });
      if (!version?.ok) return rollbackTx(Result.fail(version?.error || "Entry version write failed"));
      const next = {
        ...current,
        directoryCategoryClassification: classification,
        sections: { ...(current.sections || {}), 投资领域: payload.investmentField || current.sections?.投资领域 || "" },
        companyIntroData: mergeInvestmentField(current.companyIntroData, payload.investmentField),
        currentVersionId: version.id || current.currentVersionId,
        currentVersionNo: version.versionNo || current.currentVersionNo
      };
      const prepared = await prepareEntryForStorage(next);
      const revision = await upsertEntryWithClient(tx, prepared.entry);
      await appendOutboxEventWithClient(tx, createEntryUpdatedEvent({
        entry: prepared.entry, aggregateRevision: revision, actor, reason,
        changedFields: COMMAND_FIELDS["company.directory_classification"],
        correlationId: `${source}:${entryId}`
      }));
      await appendAuditEventWithClient(tx, {
        id: `audit-company-directory-classification:${entryId}:revision-${revision}`,
        type: String(payload.auditType || "company.directory_classification.committed"),
        at: payload.at || new Date().toISOString(),
        detail: {
          actor, entryId, reason, source, versionId: version.id || "",
          categories: classification.categories, investmentField: payload.investmentField || "",
          previousInvestmentField: String(current.sections?.投资领域 || ""),
          previousRevision: actualRevision, revision
        }
      });
      return Result.ok({ entryId, entry: prepared.entry, revision, previousRevision: actualRevision,
        versionId: version.id || "", versionNo: version.versionNo || "" });
    })).catch((error) => Result.fail(error, { entryId }));
  };
}

function createProfileIsolationCommand(deps) {
  const {
    withClient, prepareEntryForStorage, upsertEntryWithClient,
    recordEntryVersionWithClient, appendOutboxEventWithClient, appendAuditEventWithClient
  } = deps;
  return async function updateCompanyProfileIsolation(entryId, patch = {}, options = {}) {
    const id = String(entryId || "").trim();
    const expectedRevision = normalizeExpectedRevision(options.expectedRevision);
    if (!id) return Result.fail("entryId required");
    if (expectedRevision === null) return Result.fail("Entry revision required");
    if (![recordEntryVersionWithClient, appendOutboxEventWithClient, appendAuditEventWithClient]
      .every((value) => typeof value === "function")) {
      return Result.fail("Company profile isolation boundary unavailable");
    }
    const actor = String(options.actor || "公司画像实体隔离");
    const reason = String(options.reason || "高风险公司画像实体隔离");
    const source = String(options.source || "company_profile_isolation");
    return withClient((client) => withTransaction(client, async (tx, { rollback: rollbackTx }) => {
      const locked = await lockEntry(tx, id);
      const current = locked.rows?.[0]?.data;
      if (!current) return rollbackTx(Result.fail("Entry not found", { code: "ENTRY_NOT_FOUND" }));
      if (current.type !== "公司") return rollbackTx(Result.fail("Company entry required"));
      const actualRevision = Number(locked.rows[0].revision || 0);
      const conflict = revisionConflict(expectedRevision, actualRevision);
      if (conflict) return rollbackTx(conflict);
      const version = await recordEntryVersionWithClient(tx, {
        entry: { ...current, entryRevision: actualRevision }, actor, reason: `${reason}前快照`, source
      });
      if (!version?.ok) return rollbackTx(Result.fail(version?.error || "Entry version write failed"));
      const next = {
        ...current,
        companyProfileQuality: patch.companyProfileQuality || current.companyProfileQuality || {},
        updatedAt: patch.updatedAt || current.updatedAt || "",
        currentVersionId: version.id || current.currentVersionId,
        currentVersionNo: version.versionNo || current.currentVersionNo
      };
      const prepared = await prepareEntryForStorage(next);
      const revision = await upsertEntryWithClient(tx, prepared.entry);
      await appendOutboxEventWithClient(tx, createEntryUpdatedEvent({
        entry: prepared.entry, aggregateRevision: revision, actor, reason,
        changedFields: COMMAND_FIELDS["company.profile_isolation"], correlationId: `${source}:${id}`
      }));
      await appendAuditEventWithClient(tx, {
        id: `audit-company-profile-isolation:${id}:revision-${revision}`,
        type: "company.profile_v2.isolated",
        at: patch.updatedAt || new Date().toISOString(),
        detail: { actor, entryId: id, title: current.title || "", isolation: patch.companyProfileQuality?.isolation || null,
          versionId: version.id || "", previousRevision: actualRevision, revision, contentPreserved: true, retryable: true }
      });
      return Result.ok({ entryId: id, entry: prepared.entry, revision, previousRevision: actualRevision,
        versionId: version.id || "", versionNo: version.versionNo || "" });
    })).catch((error) => Result.fail(error, { entryId: id }));
  };
}

function createFundingParticipantRepairCommand(deps) {
  const { withClient, upsertEntryWithClient, recordEntryVersionWithClient } = deps;
  return async function commitCompanyFundingParticipantRepair({
    entryId = "", nextEntry = null, actor = "公司融资参与方自动修复",
    reason = "公司融资参与方语义修复前快照", source = "company_funding_participant_repair",
    expectedRevision = null
  } = {}) {
    const id = String(entryId || nextEntry?.id || "").trim();
    if (!id || nextEntry?.id !== id) return Result.fail("matching entryId and nextEntry required");
    if (typeof recordEntryVersionWithClient !== "function") return Result.fail("Entry version boundary unavailable");
    try {
      return await withClient((client) => withTransaction(client, async (tx) => {
        const locked = await lockEntry(tx, id);
        const current = locked.rows?.[0]?.data;
        if (!current) return rollback(Result.fail("Entry not found", { entryId: id }));
        if (current.type !== "公司" || nextEntry.type !== "公司") return rollback(Result.fail("Company entry required", { entryId: id }));
        const actualRevision = Number(locked.rows[0].revision || 0);
        const normalizedExpectedRevision = normalizeExpectedRevision(expectedRevision);
        if (normalizedExpectedRevision !== null && normalizedExpectedRevision !== actualRevision) {
          return rollback(Result.fail("Entry revision conflict", {
            code: "ENTRY_REVISION_CONFLICT", entryId: id, expectedRevision: normalizedExpectedRevision,
            actualRevision, staleWriteRejected: true
          }));
        }
        const version = await recordEntryVersionWithClient(tx, { entry: current, actor, reason, source });
        if (!version?.ok) return rollback(Result.fail(version?.error || "Entry version write failed"));
        await upsertEntryWithClient(tx, nextEntry);
        return Result.ok({ entryId: id, entry: nextEntry, versionId: version.id || "",
          versionNo: version.versionNo || "", previousRevision: actualRevision, revision: actualRevision + 1 });
      }));
    } catch (error) {
      return Result.fail(error, { entryId: id });
    }
  };
}

function createProfileV2BackfillCommand(deps) {
  const {
    withClient, prepareEntryForStorage, upsertEntryWithClient,
    recordEntryVersionWithClient, appendOutboxEventWithClient, appendAuditEventWithClient
  } = deps;
  return async function commitCompanyProfileV2Backfill({
    before = null, nextEntry = null, actor = "company-profile-v2-backfill",
    reason = "回填共享公司结构化档案 V2"
  } = {}) {
    const entryId = String(before?.id || "").trim();
    const expectedRevision = normalizeExpectedRevision(before?.entryRevision);
    if (!entryId || nextEntry?.id !== entryId) return Result.fail("matching before and nextEntry required");
    if (before.type !== "公司" || nextEntry.type !== "公司") return Result.fail("Company entry required");
    if (expectedRevision === null) return Result.fail("Entry revision required");
    if (before.title !== nextEntry.title) return Result.fail("Company identity fields are immutable during profile backfill");
    if (![recordEntryVersionWithClient, appendOutboxEventWithClient, appendAuditEventWithClient]
      .every((value) => typeof value === "function")) return Result.fail("Company profile backfill boundary unavailable");
    return withClient((client) => withTransaction(client, async (tx, { rollback: rollbackTx }) => {
      const locked = await lockEntry(tx, entryId);
      const current = locked.rows?.[0]?.data;
      if (!current) return rollbackTx(Result.fail("Entry not found", { code: "ENTRY_NOT_FOUND" }));
      const actualRevision = Number(locked.rows[0].revision || 0);
      const conflict = revisionConflict(expectedRevision, actualRevision);
      if (conflict) return rollbackTx(conflict);
      if (current.type !== "公司" || current.title !== before.title) {
        return rollbackTx(Result.fail("Company identity changed during profile backfill"));
      }
      const version = await recordEntryVersionWithClient(tx, {
        entry: { ...current, entryRevision: actualRevision }, actor,
        reason: `${reason}前快照`, source: "company_profile_v2_backfill"
      });
      if (!version?.ok) return rollbackTx(Result.fail(version?.error || "Entry version write failed"));
      const prepared = await prepareEntryForStorage({ ...nextEntry, currentVersionId: version.id, currentVersionNo: version.versionNo });
      const revision = await upsertEntryWithClient(tx, prepared.entry);
      await appendOutboxEventWithClient(tx, createEntryUpdatedEvent({
        entry: prepared.entry, aggregateRevision: revision, actor, reason: "company_profile_v2_backfill",
        changedFields: ["companyIdentity", "companyProfile", "companyProfileQuality", "companyProfileProjection", "fundingProjection", "sections"],
        correlationId: `company-profile-v2-backfill:${entryId}`
      }));
      await appendAuditEventWithClient(tx, {
        id: `audit-company-profile-v2-backfill:${entryId}:revision-${revision}`,
        type: "company.profile_v2.entry_committed", at: nextEntry.updatedAt || new Date().toISOString(),
        detail: { actor, entryId, versionId: version.id || "", previousRevision: actualRevision, revision }
      });
      return Result.ok({ entryId, revision, versionId: version.id || "", versionNo: version.versionNo || "" });
    })).catch((error) => Result.fail(error, { entryId }));
  };
}

function lockEntry(tx, entryId) {
  return tx.query("SELECT data, revision FROM wiki_entries WHERE id = $1 LIMIT 1 FOR UPDATE", [entryId]);
}

function revisionConflict(expectedRevision, actualRevision) {
  if (expectedRevision === actualRevision) return null;
  return Result.fail("Entry revision conflict", {
    code: "ENTRY_REVISION_CONFLICT", expectedRevision, actualRevision, staleWriteRejected: true
  });
}

module.exports = { createPostgresCompanyVersionedCommandStore };
