"use strict";

const { overseasRankingSql } = require("../postgres-company-similarity-projection.js");
const { Result } = require("../../../shared/result.js");
const { applyCompanyRegionFields } = require("../../../shared/company-region-field.js");
const {
  dedupeCompaniesByName,
  normalizeCompanyNameForIdentity,
  rowToCompany
} = require("./postgres-us-company-record-mapper.js");

// Matching uses source URLs, aliases and domains. Keep the presence of section
// objects for the completeness tie-breaker without transferring profile bodies.
const matchingRecordsSql = `
  SELECT company.id, company.title, company.status, company.summary, company.website,
         company.updated_at, company.created_at,
         jsonb_build_object(
           'title', d.title, 'type', d.type, 'name', d.name, 'nameEn', d."nameEn", 'englishName', d."englishName",
           'companyName', d."companyName", 'aliases', d.aliases, 'companyAliases', d."companyAliases",
           'englishAliases', d."englishAliases", 'website', d.website, 'url', d.url, 'homepage', d.homepage,
           'summary', d.summary, 'updatedAt', d."updatedAt", 'sourceUrl', d."sourceUrl",
           'sourceUrls', d."sourceUrls", 'sources', links.urls,
           'formattedSections', d."formattedSections" IS NOT NULL,
           'sections', CASE WHEN d.sections IS NOT NULL THEN jsonb_build_object(
             '官网', d.sections->'官网', '官方网站', d.sections->'官方网站', '公司官网', d.sections->'公司官网') END,
           'companyIntroData', CASE WHEN d."companyIntroData" IS NOT NULL THEN jsonb_build_object(
             'basicInfo', jsonb_build_object('website', d."companyIntroData"#>'{basicInfo,website}',
               'aliases', d."companyIntroData"#>'{basicInfo,aliases}'),
             'basic', jsonb_build_object('website', d."companyIntroData"#>'{basic,website}')) END
         ) AS data
  FROM wiki_us_companies company
  CROSS JOIN LATERAL jsonb_to_record(CASE WHEN jsonb_typeof(company.data) = 'object'
    THEN company.data ELSE '{}'::jsonb END) AS d(
    title text, type text, name text, "nameEn" text, "englishName" text, "companyName" text,
    aliases jsonb, "companyAliases" jsonb, "englishAliases" jsonb, website text, url text, homepage text,
    summary text, "updatedAt" text, "sourceUrl" text, "sourceUrls" jsonb, "formattedSections" jsonb,
    sections jsonb, "companyIntroData" jsonb, "sourceMaterials" jsonb, "sourceExcerpts" jsonb,
    "sourceEvidence" jsonb, sources jsonb)
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('url', item->'url', 'sourceUrl', item->'sourceUrl')
      ORDER BY groups.position, element.position) AS urls
    FROM unnest(ARRAY[d."sourceMaterials", d."sourceExcerpts", d."sourceEvidence", d.sources])
      WITH ORDINALITY AS groups(items, position)
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(items) = 'array' THEN items ELSE '[]'::jsonb END)
      WITH ORDINALITY AS element(item, position)
  ) AS links
  ORDER BY company.updated_at DESC NULLS LAST, company.title, company.id`;

function createPostgresUsCompanyRecordStore({ query, dateOrNull } = {}) {
  async function readUsCompanyRecords({ matchingOnly = false, similarityOnly = false } = {}) {
    const result = await query(similarityOnly ? overseasRankingSql : matchingOnly ? matchingRecordsSql : `
      SELECT id, title, status, summary, website, updated_at, created_at, data
      FROM wiki_us_companies
      ORDER BY updated_at DESC NULLS LAST, title, id
    `);
    return dedupeCompaniesByName((result?.rows || []).map(rowToCompany).filter(Boolean));
  }

  async function searchUsCompanyRecords(searchQuery, { limit = 8 } = {}) {
    const text = String(searchQuery || "").trim();
    if (text.length < 2) return [];
    const patterns = text.split(/\s+/).filter(Boolean).map(word => `%${word.replace(/[%_\\]/g, char => `\\${char}`)}%`);
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 8));
    const result = await query(`
      SELECT data
      FROM wiki_search_documents
      WHERE resource_type = 'us_company' AND (search_text ILIKE ALL($1::text[]) OR title ILIKE ANY($1::text[]))
      ORDER BY CASE WHEN title ILIKE ANY($1::text[]) THEN 0 ELSE 1 END,
        updated_at DESC NULLS LAST, title, resource_id
      LIMIT $2
    `, [patterns, safeLimit * 3]);
    return (result?.rows || []).map(row => row.data).filter(Boolean);
  }

  async function readUsCompanyDirectoryRecords() {
    const result = await query(`
      SELECT company_id AS id, title, status, summary, website, updated_at, created_at,
             list_data AS directory_data
      FROM wiki_us_company_directory_projections
      ORDER BY updated_at DESC NULLS LAST, title, id
    `);
    return dedupeCompaniesByName((result?.rows || []).map((row) => rowToCompany({
      ...row,
      data: row.directory_data
    })).filter(Boolean));
  }

  async function readUsCompanyDirectoryPage(options = {}) {
    const pageSize = normalizeLimit(options.pageSize || options.limit, 25, 100);
    const requestedPage = Math.max(1, Number.parseInt(options.page, 10) || 1);
    const filter = normalizeDirectoryFilter(options.filter);
    const category = String(options.category || "").trim().slice(0, 80);
    const queryText = String(options.q || options.query || "").replace(/\s+/g, " ").trim().slice(0, 120);
    const { sql: whereSql, params } = buildDirectoryWhere({ filter, category, queryText });
    const stats = await query(`
      SELECT
        COUNT(*) FILTER (WHERE ${whereSql})::int AS filtered_total,
        COUNT(*)::int AS total,
        COUNT(*)::int AS published,
        0::int AS linked
      FROM wiki_us_company_directory_projections
    `, params);
    const totals = stats?.rows?.[0] || {};
    const total = Number(totals.filtered_total || 0) || 0;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, pageCount);
    const pageParams = [...params, pageSize, (page - 1) * pageSize];
    const records = await query(`
      SELECT company_id AS id, title, status, summary, website, updated_at, created_at,
             list_data AS directory_data
      FROM wiki_us_company_directory_projections
      WHERE ${whereSql}
      ORDER BY ${directoryOrderBy(options.sort)}
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `, pageParams);
    const facets = await query(`
      SELECT COALESCE(NULLIF(category_level1, ''), '其他') AS category_text,
             COUNT(*)::int AS count,
             (array_agg(title ORDER BY updated_at DESC NULLS LAST, title, company_id))[1:5] AS companies
      FROM wiki_us_company_directory_projections
      WHERE ${whereSql}
      GROUP BY COALESCE(NULLIF(category_level1, ''), '其他')
      ORDER BY category_text
    `, params);
    return {
      records: (records?.rows || []).map((row) => rowToCompany({
        ...row,
        data: row.directory_data
      })).filter(Boolean),
      total,
      metrics: {
        total: Number(totals.total || 0) || 0,
        published: Number(totals.published || 0) || 0,
        linked: Number(totals.linked || 0) || 0
      },
      categoryFacets: (facets?.rows || []).map((row) => ({
        categoryText: row.category_text || "其他",
        count: Number(row.count || 0) || 0,
        companies: Array.isArray(row.companies) ? row.companies : []
      })),
      pagination: {
        page,
        pageSize,
        pageCount,
        hasPrev: page > 1,
        hasNext: page < pageCount
      }
    };
  }

  async function readUsCompanyReferenceCode(companyId = "") {
    const id = String(companyId || "").trim();
    if (!id) return "";
    const result = await query(`
      SELECT 'US' || lpad(ordinal, GREATEST(3, length(ordinal)), '0') AS reference_code
      FROM (
        SELECT id, ROW_NUMBER() OVER (ORDER BY id, title)::text AS ordinal
        FROM wiki_us_companies
      ) ranked
      WHERE id = $1
      LIMIT 1
    `, [id]);
    return String(result?.rows?.[0]?.reference_code || "");
  }

  async function readUsCompanyById(companyId = "") {
    const id = String(companyId || "").trim();
    if (!id) return null;
    const result = await query(`
      SELECT id, title, status, summary, website, updated_at, created_at, data
      FROM wiki_us_companies
      WHERE id = $1
      LIMIT 1
    `, [id]);
    return rowToCompany(result?.rows?.[0] || null);
  }

  async function readUsCompanySimilarityCorpusVersion() {
    const result = await query(`
      SELECT concat_ws(
        ':',
        (SELECT COUNT(*)::text FROM wiki_us_companies),
        COALESCE((SELECT MAX(updated_at)::text FROM wiki_us_companies), '0'),
        (SELECT COUNT(*)::text FROM wiki_us_company_sources),
        COALESCE((SELECT MAX(created_at)::text FROM wiki_us_company_sources), '0'),
        COALESCE((SELECT MAX(created_at)::text FROM wiki_us_company_versions), '0')
      ) AS corpus_version
    `);
    return String(result?.rows?.[0]?.corpus_version || "");
  }

  async function upsertUsCompanyRecord(company = {}, meta = {}) {
    const normalizedCompany = applyCompanyRegionFields(company, { refreshAutomatic: true });
    const companyId = await resolveUsCompanyIdForWriteWithQuery(query, {
      id: normalizedCompany.id || meta.companyId || "",
      title: normalizedCompany.title || normalizedCompany.nameEn || normalizedCompany.companyName || meta.title || ""
    });
    if (!companyId) return Result.fail("US company required");
    await upsertUsCompanyRecordWithQuery(
      query,
      companyId,
      normalizedCompany,
      meta,
      { dateOrNull }
    );
    return { ok: true, companyId };
  }

  async function deleteUsCompanyRecord(companyId = "") {
    const id = String(companyId || "").trim();
    if (!id) return Result.fail("US company required");
    await query("DELETE FROM wiki_us_companies WHERE id = $1", [id]);
    return { ok: true, companyId: id };
  }

  return {
    readUsCompanyRecords,
    searchUsCompanyRecords,
    readUsCompanyDirectoryRecords,
    readUsCompanyDirectoryPage,
    readUsCompanyReferenceCode,
    readUsCompanyById,
    readUsCompanySimilarityCorpusVersion,
    upsertUsCompanyRecord,
    deleteUsCompanyRecord
  };
}

function buildDirectoryWhere({ filter = "all", category = "", queryText = "" } = {}) {
  const clauses = [];
  const params = [];
  if (filter === "linked") clauses.push("FALSE");
  if (category) {
    params.push(category);
    clauses.push(`category_level1 = $${params.length}`);
  }
  const patterns = queryText.toLowerCase().split(/\s+/).filter(Boolean).map((token) => (
    `%${token.replace(/[%_\\]/g, (character) => `\\${character}`)}%`
  ));
  if (patterns.length) {
    params.push(patterns);
    clauses.push(`search_text ILIKE ALL($${params.length}::text[])`);
  }
  return { sql: clauses.length ? clauses.join(" AND ") : "TRUE", params };
}

function directoryOrderBy(sort = "") {
  if (sort === "name_asc") return "title ASC, company_id ASC";
  if (sort === "name_desc") return "title DESC, company_id DESC";
  return "updated_at DESC NULLS LAST, title ASC, company_id ASC";
}

function normalizeDirectoryFilter(value = "all") {
  const filter = String(value || "all").trim();
  return ["all", "published", "linked"].includes(filter) ? filter : "all";
}

function normalizeLimit(value, fallback, max) {
  return Math.min(max, Math.max(1, Number.parseInt(value, 10) || fallback));
}

async function resolveUsCompanyIdForWriteWithQuery(runQuery, { id = "", title = "" } = {}) {
  const explicitId = String(id || "").trim();
  const normalizedTitle = normalizeCompanyNameForIdentity(title);
  if (!normalizedTitle) return explicitId;
  const byTitle = await runQuery(`
    SELECT id, title, data
    FROM wiki_us_companies
    ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST, id
  `);
  const match = (byTitle?.rows || []).find((row) => {
    const data = row.data && typeof row.data === "object" ? row.data : {};
    return normalizeCompanyNameForIdentity(
      row.title || data.title || data.nameEn || data.companyName || ""
    ) === normalizedTitle;
  });
  return match?.id || explicitId;
}

async function upsertUsCompanyRecordWithQuery(
  runQuery,
  companyId,
  company = {},
  meta = {},
  { dateOrNull } = {}
) {
  const data = { ...(company || {}), id: companyId, usCompanyStorageVersion: 2 };
  await runQuery(`
    INSERT INTO wiki_us_companies (id, title, status, summary, website, updated_at, data)
    VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      status = EXCLUDED.status,
      summary = EXCLUDED.summary,
      website = EXCLUDED.website,
      updated_at = EXCLUDED.updated_at,
      data = EXCLUDED.data
  `, [
    companyId,
    company.title || meta.title || "",
    company.status || meta.status || "已发布",
    company.summary || company.description || "",
    company.website || "",
    dateOrNull(company.updatedAt || meta.updatedAt) || new Date().toISOString(),
    JSON.stringify(data)
  ]);
}

module.exports = {
  createPostgresUsCompanyRecordStore,
  resolveUsCompanyIdForWriteWithQuery,
  upsertUsCompanyRecordWithQuery
};
