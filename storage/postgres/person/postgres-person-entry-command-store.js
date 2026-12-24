"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { createEntryUpdatedEvent } = require("../../../entry/entry-updated-event.js");

function createPostgresPersonEntryCommandStore({
  withClient,
  prepareEntryForStorage,
  upsertEntryWithClient,
  upsertIndustryReportWithClient = async () => {},
  recordEntryVersionWithClient,
  appendOutboxEventWithClient,
  appendAuditEventWithClient
} = {}) {
  async function commitPersonEnrichmentMutation({
    person = null,
    changedCompanies = [],
    actor = "person-enrichment",
    reason = "人物资料更新",
    source = "person_enrichment",
    auditType = "person.enrichment.entry_committed"
  } = {}) {
    const entryId = String(person?.id || "").trim();
    if (!entryId || person?.type !== "人物") return Result.fail("Person entry required");
    if (!Number.isSafeInteger(Number(person.entryRevision))) return Result.fail("Entry revision required");
    const records = dedupeEntries([person, ...changedCompanies]);
    if (records.slice(1).some((entry) => entry.type !== "公司")) {
      return Result.fail("Changed company entries required");
    }
    return withClient((client) => withTransaction(client, async (tx, { rollback }) => {
      const locked = await lockAndValidateEntries(tx, records);
      if (!locked.ok) return rollback(locked);
      const current = locked.entries.get(entryId);
      const version = await recordEntryVersionWithClient(tx, {
        entry: current,
        actor,
        reason: `${reason}前快照`,
        source
      });
      if (!version?.ok) return rollback(Result.fail(version?.error || "Entry version write failed"));
      const versionedPerson = {
        ...person,
        currentVersionId: version.id,
        currentVersionNo: version.versionNo
      };
      const personRevision = await persistEntry(tx, versionedPerson);
      for (const company of records.slice(1)) await persistEntry(tx, company);
      await appendOutboxEventWithClient(tx, createEntryUpdatedEvent({
        entry: versionedPerson,
        aggregateRevision: personRevision,
        actor,
        reason: source,
        changedFields: ["personProfile", "personFacts", "evidence", "personEnrichmentJobs"],
        correlationId: `${source}:${entryId}`
      }));
      await appendAuditEventWithClient(tx, {
        id: `audit-person-enrichment:${entryId}:revision-${personRevision}`,
        type: auditType,
        at: person.updatedAt || new Date().toISOString(),
        detail: {
          actor,
          entryId,
          reason,
          source,
          versionId: version.id || "",
          previousRevision: Number(current.entryRevision || person.entryRevision),
          revision: personRevision,
          changedCompanyIds: records.slice(1).map((entry) => entry.id)
        }
      });
      return Result.ok({
        entryId,
        revision: personRevision,
        versionId: version.id || "",
        versionNo: version.versionNo || 0,
        changedCompanyIds: records.slice(1).map((entry) => entry.id)
      });
    })).catch((error) => Result.fail(error, { entryId }));
  }

  async function commitPersonQualityBackfill({
    entry = null,
    actor = "person-quality-backfill",
    reason = "人物质量确定性回填"
  } = {}) {
    const entryId = String(entry?.id || "").trim();
    const expectedRevision = Number(entry?.entryRevision);
    if (!entryId || entry?.type !== "人物") return Result.fail("Person entry required");
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return Result.fail("Entry revision required");
    return withClient((client) => withTransaction(client, async (tx, { rollback }) => {
      const locked = await tx.query(
        "SELECT data, revision FROM wiki_entries WHERE id = $1 LIMIT 1 FOR UPDATE",
        [entryId]
      );
      const current = locked.rows?.[0]?.data;
      if (!current) return rollback(Result.fail("Entry not found", { code: "ENTRY_NOT_FOUND" }));
      const actualRevision = Number(locked.rows[0].revision || 0);
      if (actualRevision !== expectedRevision) {
        return rollback(Result.fail("Entry revision conflict", {
          code: "ENTRY_REVISION_CONFLICT",
          expectedRevision,
          actualRevision,
          staleWriteRejected: true
        }));
      }
      if (current.type !== "人物") return rollback(Result.fail("Person entry required"));
      const version = await recordEntryVersionWithClient(tx, {
        entry: { ...current, entryRevision: actualRevision },
        actor,
        reason: `${reason}前快照`,
        source: "person_quality_backfill"
      });
      if (!version?.ok) return rollback(Result.fail(version?.error || "Entry version write failed"));
      const prepared = await prepareEntryForStorage({
        ...entry,
        currentVersionId: version.id,
        currentVersionNo: version.versionNo
      });
      const revision = await upsertEntryWithClient(tx, prepared.entry);
      await appendOutboxEventWithClient(tx, createEntryUpdatedEvent({
        entry: prepared.entry,
        aggregateRevision: revision,
        actor,
        reason: "person_quality_backfill",
        changedFields: ["summary", "sections", "personProfile", "personFacts"],
        correlationId: `person-quality-backfill:${entryId}`
      }));
      await appendAuditEventWithClient(tx, {
        id: `audit-person-quality-backfill:${entryId}:revision-${revision}`,
        type: "person.quality_backfill.entry_committed",
        at: entry.updatedAt || new Date().toISOString(),
        detail: { actor, entryId, versionId: version.id || "", previousRevision: actualRevision, revision }
      });
      return Result.ok({ entryId, revision, versionId: version.id || "" });
    })).catch((error) => Result.fail(error, { entryId }));
  }

  async function persistEntry(tx, entry) {
    const prepared = await prepareEntryForStorage(entry);
    const revision = await upsertEntryWithClient(tx, prepared.entry);
    if (prepared.industryReport) await upsertIndustryReportWithClient(tx, prepared.industryReport);
    return revision;
  }

  return { commitPersonEnrichmentMutation, commitPersonQualityBackfill };
}

async function lockAndValidateEntries(client, entries) {
  const ids = entries.map((entry) => entry.id).sort();
  const result = await client.query(
    "SELECT id, data, revision FROM wiki_entries WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE",
    [ids]
  );
  const rows = new Map((result.rows || []).map((row) => [row.id, row]));
  for (const entry of entries) {
    const row = rows.get(entry.id);
    if (!row) return Result.fail("Entry not found", { code: "ENTRY_NOT_FOUND", entryId: entry.id });
    const expectedRevision = Number(entry.entryRevision);
    const actualRevision = Number(row.revision || 0);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== actualRevision) {
      return Result.fail("Entry revision conflict", {
        code: "ENTRY_REVISION_CONFLICT",
        entryId: entry.id,
        expectedRevision,
        actualRevision,
        staleWriteRejected: true
      });
    }
  }
  return Result.ok({
    entries: new Map(Array.from(rows, ([id, row]) => [id, { ...row.data, entryRevision: Number(row.revision || 0) }]))
  });
}

function dedupeEntries(entries = []) {
  return Array.from(new Map(entries.filter((entry) => entry?.id).map((entry) => [entry.id, entry])).values());
}

module.exports = { createPostgresPersonEntryCommandStore };
