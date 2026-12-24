"use strict";

const { lockJobExecutionWithClient } = require("./jobs/postgres-job-execution-guard.js");
const { buildLateExecutionArtifacts } = require("../../entry/entry-execution-retention.js");
const { recordPublicationEffectsWithClient } = require("./jobs/postgres-publication-effects-store.js");
const { linkPublishedRadarCandidatesWithClient } = require("./radar/postgres-radar-publication-link-store.js");
const { lockRadarDraftApproval, verifyRadarDraftApprovalDeadline } = require("./radar/postgres-radar-draft-approval-guard.js");
const { writeEntryVersionWithClient } = require("./postgres-entry-version-writer.js");
const { createEntryPublishedEvent } = require("../../entry/entry-publication-event.js");
const { createEntryQualityDecision } = require("../../quality/entry-quality-decision.js");
const { publicationInputHash, lockPublicationReceipt, savePublicationReceipt } = require("./entry/postgres-publication-receipt-store.js");
const {
  rejectAutomaticRadarPublicationForDeletedIdentityWithClient
} = require("./entry/postgres-entry-delete-tombstone-store.js");
const { Result } = require("../../shared/result.js");
const { withTransaction } = require("../../shared/unit-of-work.js");
const {
  mergeCommittedCompanyEntry,
  mergeCommittedPersonEntry,
  reassignRelatedEntryToCommittedCompany,
  buildPersonCompanyKeySet,
  normalizeSourceUsageForCommittedEntry
} = require("./postgres-entry-merge-utils.js");
const { readMatchingCompanyEntryWithClient } = require("./wiki-store/postgres-company-match-candidate-store.js");
const {
  createPostgresEntryRegenerationCommitService
} = require("./entry/postgres-entry-regeneration-commit-service.js");

function createPostgresEntryCommitStore({
  withClient,
  readEntryById,
  readSourcesByIds,
  prepareEntryForStorage,
  prepareRadarPublicationLinks,
  upsertEntryWithClient,
  upsertIndustryReportWithClient,
  upsertSourceWithClient,
  upsertDraftWithClient,
  upsertPipelineItemWithClient,
  recordEntryVersionWithClient = writeEntryVersionWithClient,
  appendOutboxEventWithClient = null,
  appendQualityDecisionWithClient = null,
  appendAuditEventWithClient = null,
  stableHash,
  dateOrNull
} = {}) {
  const sourceStoreOptions = { stableHash, dateOrNull };
  const { commitRegenerationDraftState } = createPostgresEntryRegenerationCommitService({
    withClient,
    prepareEntryForStorage,
    upsertEntryWithClient,
    upsertIndustryReportWithClient,
    upsertSourceWithClient,
    upsertDraftWithClient,
    upsertPipelineItemWithClient,
    sourceStoreOptions
  });

  async function commitApprovedDraftState({
    draftId, entry, relatedEntries = [], sources = [], pipeline = [], executionLease = null,
    candidateExecution = null, publicationEffects = null, publicationEvent = null,
    qualityDecision = null
  } = {}) {
    const id = String(draftId || "").trim();
    if (!id || !entry?.id) return Result.fail("draft and entry required");
    if (executionLease && candidateExecution) return Result.fail("发布不能混用两种执行所有者", { code: "RADAR_DRAFT_APPROVAL_CONFLICT" });
    if (candidateExecution && entry.type !== "公司") return Result.fail("雷达复审只能发布公司草稿", { code: "RADAR_DRAFT_APPROVAL_CONFLICT" });
    const receiptInputHash = publicationEffects ? publicationInputHash({ entry, relatedEntries, sources, pipeline, publicationEffects }) : null;
    return withClient((client) => (
      withTransaction(client, async (tx, { rollback }) => {
        const ownership = await lockJobExecutionWithClient(tx, executionLease);
        if (!ownership.ok) return ownership;
        if (receiptInputHash) {
          const prior = await lockPublicationReceipt(tx, { draftId: id, inputHash: receiptInputHash });
          if (!prior.ok) return prior;
          if (prior.receipt) {
            const replayOwnership = await lockJobExecutionWithClient(tx, executionLease);
            return replayOwnership.ok ? prior.receipt : replayOwnership;
          }
        }
        const candidateOwnership = await lockRadarDraftApproval(tx, candidateExecution, id);
        if (!candidateOwnership.ok) return candidateOwnership;
        await tx.query("DELETE FROM wiki_drafts WHERE id = $1", [id]);
        const commitTarget = await resolveApprovedEntryCommitTarget(tx, entry);
        const committedEntry = commitTarget.entry;
        if (!commitTarget.existing) {
          const deletionConflict = await rejectAutomaticRadarPublicationForDeletedIdentityWithClient(tx, {
            executionLease, candidateExecution, entry: committedEntry
          });
          if (!deletionConflict.ok) return rollback(deletionConflict);
        }
        const linked = await linkPublishedRadarCandidatesWithClient(tx, {
          executionLease, draftId: id, entry: committedEntry, prepareLinks: prepareRadarPublicationLinks
        });
        if (!linked.ok) return rollback(linked);
        const prepared = await prepareEntryForStorage(committedEntry);
        await upsertEntryWithClient(tx, prepared.entry);
        if (prepared.industryReport) await upsertIndustryReportWithClient(tx, prepared.industryReport);
        await markPaperAnalysisPublished(tx, committedEntry);
        await markProspectusAnalysisPublished(tx, committedEntry);
        const relatedIdMap = {};
        for (const relatedEntry of relatedEntries || []) {
          if (!relatedEntry?.id || relatedEntry.id === entry.id || relatedEntry.id === committedEntry.id) continue;
          const normalizedRelatedEntry = reassignRelatedEntryToCommittedCompany(relatedEntry, {
            originalCompany: entry,
            committedCompany: committedEntry
          });
          const relatedCommitTarget = await resolveRelatedEntryCommitTarget(tx, normalizedRelatedEntry);
          if (!relatedCommitTarget.entry?.id || relatedCommitTarget.entry.id === committedEntry.id) continue;
          const relatedPrepared = await prepareEntryForStorage(relatedCommitTarget.entry);
          relatedIdMap[relatedEntry.id] = relatedCommitTarget.entry.id;
          await upsertEntryWithClient(tx, relatedPrepared.entry);
          if (relatedPrepared.industryReport) await upsertIndustryReportWithClient(tx, relatedPrepared.industryReport);
        }
        for (const source of sources || []) {
          await upsertSourceWithClient(tx, normalizeSourceUsageForCommittedEntry(source, {
            originalEntryId: entry.id,
            committedEntryId: committedEntry.id
          }), sourceStoreOptions);
        }
        for (const item of pipeline || []) {
          await upsertPipelineItemWithClient(tx, item);
        }
        const publication = await commitPublicationRecords({
          tx, draftId: id, committedEntry, candidateExecution, publicationEffects,
          publicationEvent, qualityDecision, relatedIdMap, stableHash,
          recordEntryVersionWithClient, appendOutboxEventWithClient,
          appendQualityDecisionWithClient, appendAuditEventWithClient
        });
        if (!publication.ok) return rollback(publication);
        const { publicationVersion, publicationJobId, qualityDecisionId } = publication;
        const result = {
          ok: true,
          ...(publicationJobId ? { publicationJobId } : {}),
          ...(publicationVersion ? { publicationVersion } : {}),
          ...(publicationVersion ? { versionId: publicationVersion.id, versionNo: publicationVersion.versionNo } : {}),
          ...(qualityDecisionId ? { qualityDecisionId } : {}),
          entryId: committedEntry.id,
          mergedIntoEntryId: commitTarget.merged ? committedEntry.id : "",
          skippedEntryId: commitTarget.merged ? entry.id : ""
        };
        if (receiptInputHash) await savePublicationReceipt(tx, { draftId: id, inputHash: receiptInputHash, result });
        // Other row locks and writes can outlive the lease checked at transaction entry.
        const commitOwnership = await lockJobExecutionWithClient(tx, executionLease);
        if (!commitOwnership.ok) return rollback(commitOwnership);
        const candidateDeadline = await verifyRadarDraftApprovalDeadline(tx, candidateOwnership.receipt);
        if (!candidateDeadline.ok) return rollback(candidateDeadline);
        return result;
      }).catch((error) => ({ ok: false, error: error.message }))
    ));
  }

  async function resolveApprovedEntryCommitTarget(client, entry = {}) {
    if (entry?.type !== "公司") return { entry, merged: false, existing: false };
    const existing = await findMatchingCompanyEntryForCommit(client, entry);
    if (!existing) return { entry, merged: false, existing: false };
    if (existing.id === entry.id) return { entry, merged: false, existing: true };
    return { entry: mergeCommittedCompanyEntry(existing, entry), merged: true, existing: true };
  }

  async function findMatchingCompanyEntryForCommit(client, entry = {}) {
    return readMatchingCompanyEntryWithClient(client, entry, { lockCandidates: true });
  }

  async function resolveRelatedEntryCommitTarget(client, entry = {}) {
    if (entry?.type !== "人物") return { entry, merged: false };
    const existing = await findMatchingPersonEntryForCommit(client, entry);
    if (!existing || existing.id === entry.id) return { entry, merged: false };
    return { entry: mergeCommittedPersonEntry(existing, entry), merged: true };
  }

  async function findMatchingPersonEntryForCommit(client, entry = {}) {
    const title = String(entry?.title || "").trim();
    if (!title) return null;
    const result = await client.query("SELECT data FROM wiki_entries WHERE entry_type = '人物' AND title = $1 FOR UPDATE", [title]);
    const incomingCompanies = buildPersonCompanyKeySet(entry);
    return (result.rows || []).map((row) => row.data).filter(Boolean).find((person) => {
      if (person.id === entry.id) return true;
      const existingCompanies = buildPersonCompanyKeySet(person);
      if (!incomingCompanies.size || !existingCompanies.size) return false;
      return Array.from(incomingCompanies).some((company) => existingCompanies.has(company));
    }) || null;
  }

  async function readEntrySourceState(entryId) {
    const entry = await readEntryById(entryId);
    if (!entry) return { entries: [], sources: [], drafts: [], pipeline: [] };
    const sources = await readSourcesByIds(entry.sourceIds || []);
    return { entries: [entry], sources, drafts: [], pipeline: [] };
  }

  async function commitIngestResultState({ source = null, sources = [], draft = null, pipelineItem = null, executionLease = null, publicationInput = null } = {}) {
    if (!source?.id && !draft?.id && !pipelineItem?.id) return Result.fail("ingest result required");
    return withClient((client) => (
      withTransaction(client, async (tx, { rollback }) => {
        const ownership = await lockJobExecutionWithClient(tx, executionLease);
        if (!ownership.ok) return retainIngestConflict(tx, { source, sources, draft }, executionLease, ownership);
        if (draft?.id && (publicationInput || executionLease)) {
          const prior = publicationInput && publicationInput.draftId !== draft.id
            ? Result.fail("发布输入与草稿身份不一致", { code: "PUBLICATION_INPUT_CHANGED" })
            : await lockPublicationReceipt(tx, { draftId: draft.id, inputHash: publicationInput?.publicationEffects ? publicationInputHash(publicationInput) : "" });
          const afterWait = await lockJobExecutionWithClient(tx, executionLease);
          if (!afterWait.ok) return retainIngestConflict(tx, { source, sources, draft }, executionLease, afterWait);
          if (prior.receipt) return { ...prior.receipt, retained: false };
          if (!prior.ok) return retainIngestConflict(tx, { source, sources, draft }, executionLease, prior);
        }
        if (source?.id) await upsertSourceWithClient(tx, source, sourceStoreOptions);
        for (const additional of sources) {
          if (additional?.id && additional.id !== source?.id) await upsertSourceWithClient(tx, additional, sourceStoreOptions);
        }
        if (draft?.id) await upsertDraftWithClient(tx, draft);
        if (pipelineItem?.id) await upsertPipelineItemWithClient(tx, pipelineItem);
        const finalOwnership = await lockJobExecutionWithClient(tx, executionLease);
        if (!finalOwnership.ok) return rollback({ ...finalOwnership, retainAfterRollback: true });
        return {
          ok: true,
          sourceId: source?.id || "",
          draftId: draft?.id || "",
          pipelineItemId: pipelineItem?.id || ""
        };
      }).then(result => result.retainAfterRollback
        ? withTransaction(client, tx => retainIngestConflict(tx, { source, sources, draft }, executionLease, result))
        : result).catch((error) => ({ ok: false, error: error.message }))
    ));
  }

  async function retainIngestConflict(tx, artifacts, executionLease, failure) {
    const retained = buildLateExecutionArtifacts(artifacts, executionLease || {}, stableHash, { reason: failure.error });
    for (const source of retained.sources) await upsertSourceWithClient(tx, source, sourceStoreOptions);
    if (retained.draft) await upsertDraftWithClient(tx, retained.draft);
    return Result.fail(failure.error, { code: failure.code, conflict: true, retainedDraftId: retained.draft?.id || "" });
  }

  async function commitEntryRecords(entries = []) {
    const records = (Array.isArray(entries) ? entries : []).filter((entry) => entry?.id);
    if (!records.length) return Result.fail("entry records required");
    return withClient((client) => (
      withTransaction(client, async (tx) => {
        for (const entry of records) {
          const prepared = await prepareEntryForStorage(entry);
          await upsertEntryWithClient(tx, prepared.entry);
          if (prepared.industryReport) await upsertIndustryReportWithClient(tx, prepared.industryReport);
        }
        return {
          ok: true,
          count: records.length,
          entryIds: records.map((entry) => entry.id)
        };
      }).catch((error) => Result.fail(error))
    ));
  }

  return {
    commitApprovedDraftState,
    readEntrySourceState,
    commitRegenerationDraftState,
    commitIngestResultState,
    commitEntryRecords
  };
}

async function commitPublicationRecords({
  tx, draftId, committedEntry, candidateExecution, publicationEffects, publicationEvent,
  qualityDecision, relatedIdMap, stableHash, recordEntryVersionWithClient,
  appendOutboxEventWithClient, appendQualityDecisionWithClient, appendAuditEventWithClient
} = {}) {
  let publicationVersion = null;
  if (candidateExecution || publicationEffects || publicationEvent) {
    publicationVersion = await recordEntryVersionWithClient(tx, {
      entry: committedEntry,
      actor: publicationEvent?.actor || publicationEffects?.event?.actor || "草稿批准",
      reason: publicationEvent?.versionReason || "草稿批准发布",
      source: publicationEvent?.versionSource || (candidateExecution ? "radar_draft_publish" : "draft_publish")
    });
    await tx.query(`UPDATE wiki_entries SET data = jsonb_set(jsonb_set(data,
      '{currentVersionId}', to_jsonb($2::text), true), '{currentVersionNo}', to_jsonb($3::int), true)
      WHERE id = $1`, [committedEntry.id, publicationVersion.id, publicationVersion.versionNo]);
  }
  const needsRevision = publicationEffects || publicationEvent || qualityDecision;
  const committedRevision = needsRevision ? Number((await tx.query(
    "SELECT revision FROM wiki_entries WHERE id=$1", [committedEntry.id]
  )).rows?.[0]?.revision) : null;
  let qualityDecisionId = "";
  if (qualityDecision) {
    if (typeof appendQualityDecisionWithClient !== "function") {
      return Result.fail("Entry quality decision store unavailable");
    }
    const persistedDecision = createEntryQualityDecision({
      subjectType: "entry", subject: committedEntry, entryRevision: committedRevision,
      draftId, decision: qualityDecision.decision, actor: qualityDecision.actor,
      decidedAt: qualityDecision.decidedAt
    });
    const savedDecision = await appendQualityDecisionWithClient(tx, persistedDecision);
    qualityDecisionId = savedDecision?.decisionId || persistedDecision.decisionId;
  }
  if (publicationEvent) {
    if (typeof appendOutboxEventWithClient !== "function" || typeof appendAuditEventWithClient !== "function") {
      return Result.fail("Entry publication effects store unavailable");
    }
    const event = createEntryPublishedEvent({
      entry: committedEntry, aggregateRevision: committedRevision, draftId,
      actor: publicationEvent.actor, edited: publicationEvent.edited,
      sourceIds: publicationEvent.sourceIds || committedEntry.sourceIds,
      autoApproved: publicationEvent.autoApproved,
      bypassQualityGate: publicationEvent.bypassQualityGate,
      occurredAt: publicationEvent.occurredAt || committedEntry.updatedAt
    });
    await appendOutboxEventWithClient(tx, event);
    await appendAuditEventWithClient(tx, {
      id: `audit-entry-published:${committedEntry.id}:revision-${committedRevision}`,
      type: "draft.approve", at: event.occurredAt,
      detail: { ...event.payload, qualityDecisionId }
    });
  }
  const publicationJobId = await recordPublicationEffectsWithClient(tx, {
    publicationEffects, draftId, entryId: committedEntry.id,
    entryRevision: committedRevision, relatedIdMap, stableHash
  });
  return Result.ok({ publicationVersion, publicationJobId, qualityDecisionId });
}

async function markPaperAnalysisPublished(client, entry = {}) {
  const paperId = String(entry?.researchPlan?.paperId || entry?.data?.paperId || "").trim();
  if (!paperId || entry?.researchTemplate !== "paper_analysis") return;
  await client.query(`
    UPDATE industry_papers
    SET final_entry_id = $2,
        status = 'published',
        failure_reason = '',
        data = jsonb_set(COALESCE(data, '{}'::jsonb), '{publishedEntryId}', to_jsonb($2::text), true),
        updated_at = now()
    WHERE id = $1
  `, [paperId, String(entry.id || "")]);
}

async function markProspectusAnalysisPublished(client, entry = {}) {
  const prospectusId = String(entry?.researchPlan?.prospectusId || entry?.data?.prospectusId || "").trim();
  if (!prospectusId || entry?.researchTemplate !== "prospectus_analysis") return;
  await client.query(`
    UPDATE industry_prospectuses
    SET final_entry_id = $2,
        status = 'published',
        failure_reason = '',
        data = jsonb_set(COALESCE(data, '{}'::jsonb), '{publishedEntryId}', to_jsonb($2::text), true),
        updated_at = now()
    WHERE id = $1
  `, [prospectusId, String(entry.id || "")]);
}

module.exports = {
  createPostgresEntryCommitStore,
  markPaperAnalysisPublished,
  markProspectusAnalysisPublished
};
