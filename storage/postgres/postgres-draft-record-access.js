"use strict";

const { Result } = require("../../shared/result.js");
const { withTransaction } = require("../../shared/unit-of-work.js");
const { BasePostgresStore } = require("./base-postgres-template.js");
const { createPostgresDraftArchiveStore } = require("./postgres-draft-archive-access.js");
const { readMatchingCompanyEntryWithClient } = require("./wiki-store/postgres-company-match-candidate-store.js");
const {
  lockSourceIdsWithClient,
  lockSourceLinkWritesWithClient
} = require("./postgres-source-link-query.js");

function createPostgresDraftStore({
  query,
  withClient,
  readSourcesByIds,
  readCompanyDirectoryTaxonomy = async () => [],
  upsertSourceWithClient,
  upsertPipelineItemWithClient,
  stableHash,
  dateOrNull
} = {}) {
  const baseStore = new BasePostgresStore({
    query,
    tableName: "wiki_drafts"
  });
  const archiveStore = createPostgresDraftArchiveStore({
    query,
    withClient,
    upsertDraftWithClient,
    upsertSourceWithClient,
    upsertPipelineItemWithClient,
    stableHash,
    dateOrNull
  });

  async function readDraftById(draftId) {
    const record = await baseStore.readJsonRecordById(draftId, ["content_hash"]);
    return attachDraftRevision(record?.data, record?.content_hash);
  }

  async function readLatestCompanyDraftByTitle(title, qualityProfile = "") {
    const normalizedTitle = String(title || "").trim();
    const normalizedProfile = String(qualityProfile || "").trim();
    if (!normalizedTitle) return null;
    const result = await query(`
      SELECT CASE
        WHEN COALESCE(data->>'createdAt', '') = '' AND created_at IS NOT NULL
          THEN jsonb_set(data, '{createdAt}', to_jsonb(created_at), true)
        ELSE data
      END AS data
      FROM wiki_drafts
      WHERE title = $1
        AND draft_type = '公司'
        AND COALESCE(data #>> '{executionRetention,status}', '') <> 'superseded'
        AND ($2 = '' OR COALESCE(data->>'qualityProfile', '') = $2)
      ORDER BY synced_at DESC, created_at DESC NULLS LAST, id DESC
      LIMIT 1
    `, [normalizedTitle, normalizedProfile]);
    return rowsToData(result)[0] || null;
  }

  async function writeDraftRecord(draft = {}) {
    if (!draft?.id) return Result.fail("draft required");
    return withClient((client) => withTransaction(client, async (tx) => {
      await lockSourceLinkWritesWithClient(tx);
      await upsertDraftWithClient(tx, draft, { stableHash, dateOrNull });
      return { ok: true, draftId: draft.id };
    }));
  }

  async function readIndustryResearchDraftReauditCandidates(limit = 20) {
    const requestedLimit = Math.max(1, Math.min(Number(limit) || 20, 100));
    const result = await query(`
      SELECT data
      FROM wiki_drafts
      WHERE draft_type = '行业'
        AND COALESCE(data->>'researchTemplate', data #>> '{researchPlan,template}', '') NOT IN (
          'paper_analysis',
          'prospectus_analysis'
        )
        AND (
          COALESCE(data #>> '{researchPlan,autoPublishEligible}', '') = 'false'
          OR COALESCE(data #>> '{researchPlan,reaudit,retryable}', '') = 'true'
        )
      ORDER BY created_at ASC, id ASC
      LIMIT $1
    `, [requestedLimit]);
    return rowsToData(result);
  }

  async function readFinancingRadarDrafts(limit = 200) {
    const requestedLimit = Math.max(1, Math.min(Number(limit) || 200, 500));
    const result = await query(`
      SELECT CASE
        WHEN COALESCE(data->>'createdAt', '') = '' AND created_at IS NOT NULL
          THEN jsonb_set(data, '{createdAt}', to_jsonb(created_at), true)
        ELSE data
      END AS data, content_hash
      FROM wiki_drafts
      WHERE COALESCE(data->>'qualityProfile', '') = 'financing_radar'
        AND COALESCE(data #>> '{executionRetention,status}', '') <> 'superseded'
        AND COALESCE(data->>'lifecycleStatus', '') NOT IN ('已发布', '已归档', '已退回')
      ORDER BY created_at ASC NULLS LAST, id ASC
      LIMIT $1
    `, [requestedLimit]);
    return (result.rows || []).map(row => attachDraftRevision(row.data, row.content_hash)).filter(Boolean);
  }

  async function readDraftApprovalState(draftId) {
    const draft = await readDraftById(draftId);
    if (!draft) return { entries: [], drafts: [], sources: [], pipeline: [], companyTaxonomy: [] };
    const sources = await readSourcesByIds(draft.sourceIds || []);
    const sourceTitles = Array.from(new Set(sources.map((source) => String(source.title || "").trim()).filter(Boolean)));
    const [entries, pipelineResult, companyTaxonomy] = await Promise.all([
      readDraftApprovalEntries(draft),
      sourceTitles.length
        ? query("SELECT data FROM wiki_pipeline_items WHERE title = ANY($1::text[])", [sourceTitles])
        : Promise.resolve({ rows: [] }),
      draft.type === "公司" ? readCompanyDirectoryTaxonomy() : Promise.resolve([])
    ]);
    return {
      entries,
      drafts: [draft],
      sources,
      pipeline: (pipelineResult?.rows || []).map((row) => row.data).filter(Boolean),
      companyTaxonomy
    };
  }

  async function readDraftApprovalContext(draft = {}) {
    if (!draft?.id) return { entries: [], drafts: [], sources: [], pipeline: [], companyTaxonomy: [] };
    const [entries, companyTaxonomy] = await Promise.all([
      readDraftApprovalEntries(draft),
      draft.type === "公司" ? readCompanyDirectoryTaxonomy() : Promise.resolve([])
    ]);
    return {
      entries,
      drafts: [],
      sources: [],
      pipeline: [],
      companyTaxonomy
    };
  }

  async function readDraftApprovalEntries(draft) {
    if (draft.type === "公司") return readCompanyDraftApprovalEntries(draft);
    const matchingEntries = await query(`
      SELECT data FROM wiki_entries WHERE title = $1 AND entry_type = $2 ORDER BY title, id
    `, [draft.title || "", draft.type || ""]).then(rowsToData);
    if (draft.type !== "人物") return matchingEntries;
    const companyIds = uniqueStrings((draft.personProfile?.companyRelations || []).flatMap((relation) => [
      relation.companyEntryId,
      relation.companyId
    ]));
    const companyNames = uniqueStrings([
      ...(draft.personProfile?.currentCompanies || []),
      ...(draft.personProfile?.companyRelations || []).map((relation) => relation.companyName)
    ]);
    if (!companyIds.length && !companyNames.length) return matchingEntries;
    const companies = await query(`
      SELECT data
      FROM wiki_entries
      WHERE entry_type = '公司'
        AND (id = ANY($1::text[]) OR title = ANY($2::text[]))
      ORDER BY title, id
    `, [companyIds, companyNames]).then(rowsToData);
    return [...matchingEntries, ...companies];
  }

  async function readCompanyDraftApprovalEntries(draft) {
    const [matchingCompany, peopleResult] = await Promise.all([
      readMatchingCompanyEntryWithClient(query, draft),
      query("SELECT data FROM wiki_entries WHERE entry_type = '人物' ORDER BY title, id")
    ]);
    return [matchingCompany, ...rowsToData(peopleResult)].filter(Boolean);
  }

  function uniqueStrings(values = []) {
    return Array.from(new Set((values || []).map((value) => String(value || "").trim()).filter(Boolean)));
  }

  return {
    readDraftById,
    readLatestCompanyDraftByTitle,
    writeDraftRecord,
    archiveDraftRecord: archiveStore.archiveDraftRecord,
    readIndustryResearchDraftReauditCandidates,
    readFinancingRadarDrafts,
    readDraftArchivalCandidates: archiveStore.readDraftArchivalCandidates,
    rejectDraftRecord: archiveStore.rejectDraftRecord,
    readDraftApprovalState,
    readDraftApprovalContext
  };
}

function rowsToData(result = {}) {
  return (result?.rows || []).map((row) => row.data).filter(Boolean);
}

async function upsertDraftWithClient(client, draft = {}, { stableHash, dateOrNull } = {}) {
  if (!draft?.id) return;
  const { draftRevision: _draftRevision, ...persistableDraft } = draft;
  await lockSourceLinkWritesWithClient(client);
  await lockSourceIdsWithClient(client, persistableDraft.sourceIds || []);
  await client.query(`
    INSERT INTO wiki_drafts (id, title, draft_type, status, created_at, content_hash, data)
    VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      draft_type = EXCLUDED.draft_type,
      status = EXCLUDED.status,
      created_at = EXCLUDED.created_at,
      content_hash = EXCLUDED.content_hash,
      data = EXCLUDED.data,
      synced_at = now()
  `, [
    String(persistableDraft.id),
    persistableDraft.title || "",
    persistableDraft.type || "",
    persistableDraft.status || persistableDraft.quality?.status || "",
    dateOrNull(persistableDraft.createdAt),
    stableHash(persistableDraft),
    JSON.stringify(persistableDraft)
  ]);
}

function attachDraftRevision(draft, contentHash) {
  if (!draft || !String(contentHash || "").trim()) return draft || null;
  return { ...draft, draftRevision: String(contentHash) };
}

module.exports = {
  createPostgresDraftStore,
  upsertDraftWithClient
};
