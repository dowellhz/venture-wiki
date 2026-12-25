"use strict";

const { companyRankingSql } = require("./postgres-company-similarity-projection.js");
const { hydrateEntryContent } = require("../../entry/entry-content-store.js");
const { normalizeLegacyEntry } = require("../../entry/entry-legacy-normalizer.js");
const { BasePostgresStore } = require("./base-postgres-template.js");
const {
  attachDirectoryCategoriesToEntry
} = require("./postgres-entry-directory-category-store.js");

function createPostgresEntryReadStore({
  query,
  entryContentStore = null,
  hydrateIndustryReportEntry = async (entry) => entry
} = {}) {
  const baseStore = new BasePostgresStore({
    query,
    tableName: "wiki_entries"
  });
  const searchEntriesByText = createEntryTextSearch({ query });

  async function searchExactWikiTitles(searchQuery, { limit = 8 } = {}) {
    const title = String(searchQuery || "").trim();
    if (title.length < 2) return { entries: [], companies: [] };
    const result = await query(`
      SELECT resource_type, data
      FROM wiki_search_documents
      WHERE resource_type IN ('entry', 'us_company')
        AND left(lower(title), 160) = left(lower($1::text), 160)
        AND lower(title) = lower($1::text)
      ORDER BY updated_at DESC NULLS LAST, resource_type, resource_id
      LIMIT $2
    `, [title, Math.max(1, Math.min(20, Number.parseInt(limit, 10) || 8))]);
    const rows = result?.rows || [];
    return {
      entries: rows.filter(row => row.resource_type === "entry").map(row => row.data).filter(Boolean),
      companies: rows.filter(row => row.resource_type === "us_company").map(row => row.data).filter(Boolean)
    };
  }

  async function readEntryById(entryId) {
    const id = String(entryId || "").trim();
    if (!id) return null;
    const storedRow = await baseStore.readJsonRecordById(id, ["revision"]);
    const entry = storedRow?.data ? { ...storedRow.data, entryRevision: Number(storedRow.revision || 0) } : null;
    const hydratedEntry = await hydrateIndustryReportEntry(await hydrateEntryContent(entry, entryContentStore));
    const normalizedEntry = normalizeLegacyEntry(hydratedEntry).value;
    if (!normalizedEntry || normalizedEntry.type !== "公司") return normalizedEntry;
    const personIds = (normalizedEntry.peopleLinks || [])
      .map((link) => String(link?.personEntryId || link?.personId || "").trim())
      .filter(Boolean);
    const [result, peopleResult] = await Promise.all([query(`
      SELECT categories AS directory_categories,
             category_text AS directory_category_text,
             taxonomy_hash AS directory_category_hash
      FROM wiki_entry_directory_categories
      WHERE entry_id = $1
        AND entry_type = '公司'
      LIMIT 1
    `, [id]), personIds.length ? query(`
      SELECT data
      FROM wiki_entries
      WHERE entry_type = '人物' AND id = ANY($1::text[])
    `, [personIds]) : Promise.resolve({ rows: [] })]);
    const categoryRow = result?.rows?.[0] || {};
    const projected = attachDirectoryCategoriesToEntry(normalizedEntry, categoryRow);
    return {
      ...projected,
      generationStage: resolveCompanyGenerationStage(projected, (peopleResult.rows || []).map((item) => item.data))
    };
  }

  async function readEntryRelationProjectionInput(entryId) {
    const entry = await readEntryById(entryId);
    if (!entry || entry.type !== "公司") return entry;
    const result = await query(`
      SELECT categories, taxonomy_hash, updated_at
      FROM wiki_entry_directory_categories
      WHERE entry_id = $1 AND entry_type = '公司'
      LIMIT 1
    `, [entry.id]);
    const category = result?.rows?.[0];
    if (!category) return entry;
    return {
      ...entry,
      directoryCategoryClassification: {
        ...(entry.directoryCategoryClassification || {}),
        categories: Array.isArray(category.categories) ? category.categories.slice(0, 1) : [],
        taxonomyHash: category.taxonomy_hash || "",
        updatedAt: category.updated_at || "",
        source: "wiki_entry_directory_categories"
      }
    };
  }

  async function readEntriesByNames(names = [], options = {}) {
    const normalizedNames = Array.from(new Set((names || []).map((name) => String(name || "").trim()).filter(Boolean)));
    if (!normalizedNames.length) return [];
    const searchOnly = options.projection === "search";
    const result = await query(`
      WITH matches AS MATERIALIZED (
        SELECT ${searchOnly ? "data" : "resource_id"}
        FROM wiki_search_documents
        WHERE resource_type = 'entry' AND (
          title = ANY($1::text[])
          OR EXISTS (
            SELECT 1
            FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(data->'aliases') = 'array' THEN data->'aliases' ELSE '[]'::jsonb END) AS alias(value)
            WHERE alias.value = ANY($1::text[])
          )
        )
      )
      ${searchOnly
        ? "SELECT data FROM matches"
        : "SELECT entry.data FROM matches JOIN wiki_entries entry ON entry.id = matches.resource_id"}
    `, [normalizedNames]);
    return (result?.rows || []).map((row) => row.data).filter(Boolean);
  }

  async function readEntriesByType(entryType) {
    const type = String(entryType || "").trim();
    if (!type) return [];
    const result = await query(`
      SELECT data, revision
      FROM wiki_entries
      WHERE entry_type = $1
      ORDER BY updated_at DESC NULLS LAST, title, id
    `, [type]);
    return (result?.rows || []).map((row) => row.data
      ? {
          ...row.data,
          ...(row.revision === undefined || row.revision === null
            ? {}
            : { entryRevision: Number(row.revision) })
        }
      : null).filter(Boolean);
  }

  async function readCompanySimilarityEntries({ similarityOnly = false } = {}) {
    const result = await query(similarityOnly ? companyRankingSql : `
      SELECT entry.data,
             COALESCE(category.categories, '[]'::jsonb) AS directory_categories,
             COALESCE(category.category_text, '') AS directory_category_text
      FROM wiki_entries entry
      LEFT JOIN wiki_entry_directory_categories category
        ON category.entry_id = entry.id
       AND category.entry_type = '公司'
      WHERE entry.entry_type = '公司'
        AND entry.status = '已发布'
      ORDER BY entry.updated_at DESC NULLS LAST, entry.title, entry.id
    `);
    return (result?.rows || [])
      .map((row) => attachDirectoryCategoriesToEntry(row.data, row))
      .filter((entry) => entry?.id);
  }

  async function readCompanySimilarityCorpusVersion() {
    const result = await query(`
      SELECT concat_ws(
        ':',
        COUNT(*)::text,
        COALESCE(MAX(entry.updated_at)::text, '0'),
        COUNT(category.entry_id)::text,
        COALESCE(MAX(category.updated_at)::text, '0')
      ) AS corpus_version
      FROM wiki_entries entry
      LEFT JOIN wiki_entry_directory_categories category
        ON category.entry_id = entry.id
       AND category.entry_type = '公司'
      WHERE entry.entry_type = '公司'
        AND entry.status = '已发布'
    `);
    return String(result?.rows?.[0]?.corpus_version || "");
  }

  async function readCompanyEntryRefs() {
    const result = await query(`
      SELECT resource_id AS id, title, data->>'type' AS entry_type,
             CASE WHEN jsonb_typeof(data->'companyAliases') = 'array' THEN data->'companyAliases' ELSE '[]'::jsonb END AS company_aliases,
             CASE WHEN jsonb_typeof(data->'aliases') = 'array' THEN data->'aliases' ELSE '[]'::jsonb END AS aliases
      FROM wiki_search_documents
      WHERE resource_type = 'entry' AND data->>'type' = '公司'
      ORDER BY id, title
    `);
    return (result?.rows || []).map((row) => ({
      id: row?.id || "",
      title: row?.title || "",
      type: row?.entry_type || "公司",
      companyAliases: Array.isArray(row?.company_aliases) ? row.company_aliases : [],
      aliases: Array.isArray(row?.aliases) ? row.aliases : []
    })).filter((entry) => entry.id);
  }

  return {
    readEntryById,
    readEntryRelationProjectionInput,
    readEntriesByNames,
    readEntriesByType,
    readCompanySimilarityEntries,
    readCompanySimilarityCorpusVersion,
    readPersonStatusEntries: createPersonStatusReader({ query }),
    readCompanyEntryRefs,
    searchExactWikiTitles,
    searchEntriesByText
  };
}

function resolveCompanyGenerationStage(entry = {}, people = []) {
  const personEnriching = (people || []).some((person) => (
    ["queued", "enriching"].includes(String(person?.personProfile?.dataStatus || ""))
  ));
  if (personEnriching) return { code: "people_enrichment", label: "人物补全中" };
  if (["scheduled", "running"].includes(String(entry.autoRemediation?.status || ""))) {
    return { code: "profile_warning_repair", label: "Profile warning 修复中" };
  }
  if (["pending", "missing", "stale"].includes(String(entry.directoryCategoryStatus || ""))) {
    return { code: "initial_published", label: "初版已发布，分类处理中" };
  }
  return { code: "stable", label: "" };
}

function createPersonStatusReader({ query }) {
  return async function readPersonStatusEntries({ personIds = [], companyNames = [], limit = 50 } = {}) {
    const ids = uniqueStrings(personIds);
    const companies = uniqueStrings(companyNames).map((name) => name.toLowerCase());
    if (!ids.length && !companies.length) return [];
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
    if (!companies.length) {
      const result = await query(`
        SELECT data FROM wiki_entries
        WHERE entry_type = '人物' AND id = ANY($1::text[])
        ORDER BY updated_at DESC NULLS LAST, id LIMIT $2
      `, [ids, safeLimit]);
      return (result?.rows || []).map(row => row.data).filter(Boolean);
    }
    const result = await query(`
      SELECT data
      FROM wiki_entries
      WHERE entry_type = '人物'
        AND (
          id = ANY($1::text[])
          OR EXISTS (
            SELECT 1
            FROM jsonb_array_elements_text(
              CASE WHEN jsonb_typeof(data->'personProfile'->'currentCompanies') = 'array'
                THEN data->'personProfile'->'currentCompanies'
                ELSE '[]'::jsonb
              END
            ) AS company(value)
            WHERE lower(btrim(company.value)) = ANY($2::text[])
          )
          OR EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(data->'personProfile'->'companyRelations') = 'array'
                THEN data->'personProfile'->'companyRelations'
                ELSE '[]'::jsonb
              END
            ) AS relation(value)
            WHERE lower(btrim(COALESCE(relation.value->>'companyName', ''))) = ANY($2::text[])
               OR EXISTS (
                 SELECT 1
                 FROM jsonb_array_elements_text(
                   CASE WHEN jsonb_typeof(relation.value->'companyNames') = 'array'
                     THEN relation.value->'companyNames'
                     ELSE '[]'::jsonb
                   END
                 ) AS relation_company(value)
                 WHERE lower(btrim(relation_company.value)) = ANY($2::text[])
               )
          )
        )
      ORDER BY updated_at DESC NULLS LAST, id
      LIMIT $3
    `, [ids, companies, safeLimit]);
    return (result?.rows || []).map((row) => row.data).filter(Boolean);
  };
}

function createEntryTextSearch({ query }) {
  return async function searchEntriesByText(searchQuery, { limit = 8 } = {}) {
    const text = String(searchQuery || "").trim();
    if (text.length < 2) return [];
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 8));
    const pattern = `%${text.replace(/[%_\\]/g, (char) => `\\${char}`)}%`;
    const result = await query(`
      SELECT data
      FROM wiki_search_documents
      WHERE resource_type = 'entry' AND search_text ILIKE $1 ESCAPE '\\'
      ORDER BY CASE WHEN title ILIKE $1 ESCAPE '\\' THEN 0 ELSE 1 END,
        updated_at DESC NULLS LAST, title, resource_id
      LIMIT $2
    `, [pattern, safeLimit * 3]);
    return (result?.rows || []).map((row) => row.data).filter(Boolean).slice(0, safeLimit * 3);
  };
}

function uniqueStrings(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean)));
}

module.exports = {
  createPostgresEntryReadStore,
  resolveCompanyGenerationStage
};
