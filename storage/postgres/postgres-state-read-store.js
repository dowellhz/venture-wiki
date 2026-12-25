"use strict";

const {
  compactClientEntry,
  compactDirectoryDraft
} = require("./postgres-client-state-compact.js");
const {
  attachDirectoryCategoriesToEntry
} = require("./postgres-entry-directory-category-store.js");
const { stripFinancingRadarArrays } = require("./radar/postgres-financing-radar-state-projection.js");

function createPostgresStateReadStore({
  getPool,
  ensureSchema,
  readFinancingRadarState,
  buildFinancingRadarAppState = null,
  readFinancingRadarMeta = null,
  readCompanyDirectoryTaxonomy = null,
  readAuthState = null,
  readLintState = null,
  readLintCompactState = null
} = {}) {
  async function readState() {
    const pool = await getPool();
    if (!pool) return null;
    await ensureSchema();
    const radarReader = typeof readFinancingRadarState === "function"
      ? readFinancingRadarState
      : async () => typeof buildFinancingRadarAppState === "function"
        ? buildFinancingRadarAppState()
        : Promise.reject(Object.assign(
          new Error("雷达权威存储能力不可用"),
          { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE" }
        ));
    const [entries, drafts, sources, pipeline, appState, usCompanyEntries, financingRadar] = await Promise.all([
      pool.query(entryRowsSql()),
      pool.query("SELECT data FROM wiki_drafts ORDER BY created_at NULLS LAST, id"),
      pool.query("SELECT data FROM wiki_sources_core ORDER BY created_at NULLS LAST, id"),
      pool.query("SELECT data FROM wiki_pipeline_items ORDER BY created_at NULLS LAST, id"),
      pool.query("SELECT key, value FROM wiki_app_state"),
      pool.query(`
        SELECT id AS entry_id, title, status, created_at, updated_at, data
        FROM wiki_us_companies
        ORDER BY updated_at DESC NULLS LAST, title
      `),
      radarReader()
    ]);
    const app = Object.fromEntries(appState.rows.map((row) => [row.key, row.value]));
    if (!financingRadar || typeof financingRadar !== "object") {
      throw Object.assign(new Error("雷达权威查询未返回完整状态"), { code: "RADAR_STORAGE_READ_UNCONFIRMED" });
    }
    const [auth, taxonomy, lint] = await Promise.all([
      typeof readAuthState === "function" ? readAuthState() : null,
      typeof readCompanyDirectoryTaxonomy === "function" ? readCompanyDirectoryTaxonomy() : null,
      typeof readLintState === "function" ? readLintState() : null
    ]);
    const stateSources = sources.rows.map((row) => row.data).filter(Boolean);
    const usCompanyRefs = usCompanyEntries.rows.map(rowToUsCompanyRef).filter(Boolean);
    const stateEntries = entries.rows.map((row) => attachDirectoryCategoriesToEntry(row.data, row)).filter(Boolean);
    return {
      schemaVersion: app.schemaVersion || "",
      entries: stateEntries,
      drafts: drafts.rows.map((row) => row.data).filter(Boolean),
      sources: stateSources,
      pipeline: pipeline.rows.map((row) => row.data).filter(Boolean),
      jobs: Array.isArray(app.jobs) ? app.jobs : [],
      usCompanyEntries: usCompanyRefs,
      companyTaxonomy: Array.isArray(taxonomy) ? taxonomy : (Array.isArray(app.companyTaxonomy) ? app.companyTaxonomy : []),
      lintConfig: lint?.lintConfig || app.lintConfig || {},
      lintHealth: lint?.lintHealth || app.lintHealth || {},
      lintFindings: Array.isArray(lint?.lintFindings) ? lint.lintFindings : (Array.isArray(app.lintFindings) ? app.lintFindings : []),
      lintExecutions: Array.isArray(lint?.lintExecutions) ? lint.lintExecutions : (Array.isArray(app.lintExecutions) ? app.lintExecutions : []),
      lintRuns: Array.isArray(lint?.lintRuns) ? lint.lintRuns : (Array.isArray(app.lintRuns) ? app.lintRuns : []),
      financingRadar,
      users: Array.isArray(auth?.users) ? auth.users : (Array.isArray(app.users) ? app.users : []),
      authSessions: Array.isArray(auth?.authSessions) ? auth.authSessions : (Array.isArray(app.authSessions) ? app.authSessions : [])
    };
  }

  async function readClientState() {
    const pool = await getPool();
    if (!pool) return null;
    await ensureSchema();
    const [entries, drafts, appState, sourceCount, pipelineCount, usCompanyEntries] = await Promise.all([
      pool.query(entryRowsSql()),
      pool.query(`
        SELECT data FROM wiki_drafts
        WHERE COALESCE(data #>> '{researchPlan,supersession,status}', '') <> 'superseded'
        ORDER BY created_at NULLS LAST, id
      `),
      pool.query(`
        SELECT key, value FROM wiki_app_state
        WHERE key = ANY($1::text[])
      `, [[
        "schemaVersion",
        "companyTaxonomy",
        "lintConfig",
        "lintHealth",
        "financingRadar"
      ]]),
      pool.query("SELECT COUNT(*)::int AS total FROM wiki_sources_core"),
      pool.query("SELECT COUNT(*)::int AS total FROM wiki_pipeline_items"),
      pool.query(`
        SELECT id AS entry_id, title, status, created_at, updated_at, data
        FROM wiki_us_companies
        ORDER BY updated_at DESC NULLS LAST, title
      `)
    ]);
    const app = Object.fromEntries(appState.rows.map((row) => [row.key, row.value]));
    const [taxonomy, lint, radarMeta] = await Promise.all([
      typeof readCompanyDirectoryTaxonomy === "function" ? readCompanyDirectoryTaxonomy() : null,
      typeof readLintCompactState === "function" ? readLintCompactState() : null,
      typeof readFinancingRadarMeta === "function" ? readFinancingRadarMeta() : null
    ]);
    const usCompanyRefs = usCompanyEntries.rows.map(rowToUsCompanyRef).filter(Boolean);
    const stateEntries = entries.rows
      .map((row) => attachDirectoryCategoriesToEntry(row.data, row))
      .filter(Boolean);
    return {
      schemaVersion: app.schemaVersion || "",
      entries: stateEntries.map((entry) => compactClientEntry(entry)).filter(Boolean),
      drafts: drafts.rows.map((row) => row.data).filter(Boolean),
      usCompanyEntries: usCompanyRefs,
      sources: [],
      pipeline: [],
      counts: {
        entries: entries.rows.length,
        drafts: drafts.rows.length,
        sources: Number(sourceCount.rows?.[0]?.total || 0),
        pipeline: Number(pipelineCount.rows?.[0]?.total || 0)
      },
      companyTaxonomy: Array.isArray(taxonomy) ? taxonomy : (Array.isArray(app.companyTaxonomy) ? app.companyTaxonomy : []),
      lintConfig: lint?.lintConfig || app.lintConfig || {},
      lintHealth: lint?.lintHealth || app.lintHealth || {},
      financingRadar: stripFinancingRadarArrays(radarMeta || app.financingRadar)
    };
  }

  async function readClientStateCore() {
    const pool = await getPool();
    if (!pool) return null;
    await ensureSchema();
    const [entryCounts, drafts, appState, sourceCount, pipelineCount, usCompanyEntries] = await Promise.all([
      pool.query("SELECT entry_type, COUNT(*)::int AS total FROM wiki_entries GROUP BY entry_type"),
      pool.query(`
        SELECT jsonb_build_object(
          'id', data->'id',
          'title', data->'title',
          'type', data->'type',
          'summary', data->'summary',
          'status', data->'status',
          'createdAt', data->'createdAt',
          'updatedAt', data->'updatedAt',
          'reviewStatus', data->'reviewStatus',
          'qualityProfile', data->'qualityProfile',
          'lifecycleStatus', data->'lifecycleStatus',
          'archivedAt', data->'archivedAt',
          'archiveReason', data->'archiveReason',
          'quality', CASE
            WHEN data->'quality' IS NULL THEN NULL
            ELSE jsonb_build_object(
              'status', data #> '{quality,status}',
              'score', data #> '{quality,score}',
              'findings', jsonb_build_array(
                data #> '{quality,findings,0}',
                data #> '{quality,findings,1}',
                data #> '{quality,findings,2}'
              )
            )
          END,
          'entryId', data->'entryId'
        ) AS data
        FROM (
          -- Read the JSON root once per row so field access reuses the decompressed value.
          -- OFFSET 0 prevents PostgreSQL from inlining it into every projection.
          SELECT id, created_at, data #> '{}' AS data
          FROM wiki_drafts
          WHERE (data->>'lifecycleStatus') IS DISTINCT FROM '已归档'
          ORDER BY created_at NULLS LAST, id
          OFFSET 0
        ) AS unpacked_drafts
        WHERE COALESCE(data #>> '{researchPlan,supersession,status}', '') <> 'superseded'
        ORDER BY created_at NULLS LAST, id
      `),
      pool.query(`
        SELECT key, value FROM wiki_app_state
        WHERE key = ANY($1::text[])
      `, [[
        "schemaVersion",
        "companyTaxonomy",
        "financingRadar"
      ]]),
      pool.query("SELECT COUNT(*)::int AS total FROM wiki_sources_core"),
      pool.query("SELECT COUNT(*)::int AS total FROM wiki_pipeline_items"),
      pool.query(`
        SELECT id AS entry_id, title, status, created_at, updated_at
        FROM wiki_us_companies
        ORDER BY updated_at DESC NULLS LAST, title
      `)
    ]);
    const app = Object.fromEntries(appState.rows.map((row) => [row.key, row.value]));
    const [taxonomy, radarMeta] = await Promise.all([
      typeof readCompanyDirectoryTaxonomy === "function" ? readCompanyDirectoryTaxonomy() : null,
      typeof readFinancingRadarMeta === "function" ? readFinancingRadarMeta() : null
    ]);
    const usCompanyRefs = usCompanyEntries.rows.map(rowToUsCompanyRef).filter(Boolean);
    const byType = Object.fromEntries(entryCounts.rows
      .map((row) => [String(row.entry_type || "").trim(), Number(row.total || 0)])
      .filter(([type]) => type));
    return {
      schemaVersion: app.schemaVersion || "",
      entries: [],
      drafts: drafts.rows.map((row) => compactDirectoryDraft(row.data)).filter(Boolean),
      usCompanyEntries: usCompanyRefs,
      sources: [],
      pipeline: [],
      counts: {
        entries: Object.values(byType).reduce((sum, count) => sum + count, 0),
        drafts: drafts.rows.length,
        sources: Number(sourceCount.rows?.[0]?.total || 0),
        pipeline: Number(pipelineCount.rows?.[0]?.total || 0),
        byType
      },
      companyTaxonomy: Array.isArray(taxonomy) ? taxonomy : (Array.isArray(app.companyTaxonomy) ? app.companyTaxonomy : []),
      financingRadar: stripFinancingRadarArrays(radarMeta || app.financingRadar),
      __core: true
    };
  }

  return {
    readState,
    readClientState,
    readClientStateCore
  };
}

function entryRowsSql() {
  return `
    SELECT entry.data,
           category.categories AS directory_categories,
           category.category_text AS directory_category_text,
           category.taxonomy_hash AS directory_category_hash
    FROM wiki_entries entry
    LEFT JOIN wiki_entry_directory_categories category ON category.entry_id = entry.id
    ORDER BY entry.title, entry.id
  `;
}

function rowToUsCompanyRef(row = {}) {
  const entryId = String(row.entry_id || "").trim();
  if (!entryId) return null;
  return {
    entryId,
    id: entryId,
    title: row.title || "",
    status: row.status || "",
    source: row.source || "",
    candidateId: row.candidate_id || "",
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : "",
    ...(row.data ? { data: row.data } : {})
  };
}

module.exports = {
  createPostgresStateReadStore
};
