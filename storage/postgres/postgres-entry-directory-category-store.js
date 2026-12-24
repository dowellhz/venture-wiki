"use strict";

const {
  getAuthoritativeCompanyDirectoryCategoryPairs,
  normalizeCompanyTaxonomy
} = require("../../shared/company-investment-category-matcher.js");
const { getLatestFinancingRound } = require("../../shared-company/company-intro-financing.js");
const { cleanBasicInfoFieldValue } = require("../../shared-company/company-intro-basic-info.js");
const {
  projectCompanyInvestmentField
} = require("../../shared-company/company-investment-field-projection.js");
const {
  resolveCompanyDirectoryClassificationStatus
} = require("../../shared/company-directory-classification.js");
const {
  buildCompanyDirectoryEntryProjection
} = require("../../company/company-directory-entry-projection.js");

async function readCompanyDirectoryTaxonomy(client, fallbackTaxonomy = []) {
  const query = typeof client === "function" ? client : (...args) => client.query(...args);
  const result = await query(`
    SELECT taxonomy
    FROM wiki_company_directory_taxonomy
    WHERE state_key = 'default'
    LIMIT 1
  `);
  const configured = normalizeCompanyTaxonomy(result?.rows?.[0]?.taxonomy);
  return configured.length ? configured : normalizeCompanyTaxonomy(fallbackTaxonomy);
}

async function upsertEntryDirectoryCategoriesWithClient(client, entry = {}, { taxonomy = [], stableHash } = {}) {
  const query = typeof client === "function" ? client : (...args) => client.query(...args);
  const entryId = String(entry?.id || "").trim();
  if (!entryId) return;
  if (entry.type !== "公司") {
    await query("DELETE FROM wiki_entry_directory_categories WHERE entry_id = $1", [entryId]);
    return;
  }
  const categories = getAuthoritativeCompanyDirectoryCategoryPairs(entry, taxonomy).slice(0, 1);
  const classificationStatus = resolveCompanyDirectoryClassificationStatus(entry, taxonomy);
  const safeCategories = categories;
  const categoryText = formatCategoryText(safeCategories) || classificationStatusText(classificationStatus);
  const taxonomyHash = stableHash ? stableHash(normalizeCompanyTaxonomy(taxonomy)) : "";
  const projection = buildCompanyDirectoryEntryProjection(entry, { categories: safeCategories });
  await query(`
    INSERT INTO wiki_entry_directory_categories (
      entry_id, entry_type, taxonomy_hash, categories, category_text,
      title, entry_status, category_level1, category_level2,
      company_stage, sort_key, list_data, updated_at
    )
    VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, now())
    ON CONFLICT (entry_id) DO UPDATE SET
      entry_type = EXCLUDED.entry_type,
      taxonomy_hash = EXCLUDED.taxonomy_hash,
      categories = EXCLUDED.categories,
      category_text = EXCLUDED.category_text,
      title = EXCLUDED.title,
      entry_status = EXCLUDED.entry_status,
      category_level1 = EXCLUDED.category_level1,
      category_level2 = EXCLUDED.category_level2,
      company_stage = EXCLUDED.company_stage,
      sort_key = EXCLUDED.sort_key,
      list_data = EXCLUDED.list_data,
      updated_at = now()
  `, [
    entryId,
    entry.type || "",
    taxonomyHash,
    JSON.stringify(safeCategories),
    categoryText,
    projection.title,
    projection.entryStatus,
    projection.categoryLevel1,
    projection.categoryLevel2,
    projection.companyStage,
    projection.sortKey,
    JSON.stringify(projection.listData)
  ]);
}

async function syncEntryDirectoryCategoriesWithClient(client, entries = [], { taxonomy = [], stableHash } = {}) {
  for (const entry of entries || []) {
    await upsertEntryDirectoryCategoriesWithClient(client, entry, { taxonomy, stableHash });
  }
}

async function rebuildEntryDirectoryCategoriesWithClient(client, { taxonomy = [], stableHash } = {}) {
  const result = await client.query("SELECT data FROM wiki_entries ORDER BY title, id");
  const entries = (result?.rows || []).map((row) => row.data).filter(Boolean);
  await syncEntryDirectoryCategoriesWithClient(client, entries, { taxonomy, stableHash });
  return {
    ok: true,
    entries: entries.length,
    companies: entries.filter((entry) => entry?.type === "公司").length
  };
}

async function readWikiDirectorySummaryWithClient(client, { taxonomy = [] } = {}) {
  const [typeRows, categoryRows, personRows] = await Promise.all([
    client.query("SELECT entry_type, COUNT(*)::int AS count FROM wiki_entries GROUP BY entry_type"),
    client.query("SELECT categories FROM wiki_entry_directory_categories WHERE entry_type = '公司'"),
    client.query(`
      SELECT data->'personProfile'->'industryCategories' AS categories
      FROM wiki_entries
      WHERE entry_type = '人物'
    `)
  ]);
  return {
    counts: Object.fromEntries((typeRows.rows || [])
      .map((row) => [String(row.entry_type || "").trim(), Number(row.count || 0)])
      .filter(([type]) => type)),
    companyTaxonomy: buildCompanyTaxonomySummaryFromRows(taxonomy, categoryRows.rows || []),
    personTaxonomy: buildPersonTaxonomySummaryFromRows(personRows.rows || [])
  };
}

async function readWikiDirectoryCompanyRootPageWithClient(client, { pageSize = 10 } = {}) {
  return readWikiDirectoryCompanyPageWithClient(client, { pageSize, page: 1 });
}

async function readWikiDirectoryCompanyPageWithClient(client, options = {}) {
  const limit = Math.max(1, Math.min(100, Number.parseInt(options.pageSize, 10) || 10));
  const requestedPage = Math.max(1, Number.parseInt(options.page, 10) || 1);
  const level1 = String(options.level1 || "").trim();
  const level2 = String(options.level2 || "").trim();
  const stageFilters = normalizeDirectoryFilterValues(options.stageFilters);
  const categoryFilters = normalizeDirectoryFilterValues(options.categoryFilters);
  const result = await client.query(`
    WITH stats AS (
      SELECT COUNT(*)::int AS total
      FROM wiki_entry_directory_categories directory
      ${companyDirectoryProjectionWhereSql({ includeListFilters: true })}
    ), meta AS (
      SELECT total,
             GREATEST(1, CEIL(total::numeric / $5::int)::int) AS total_pages,
             LEAST($6::int, GREATEST(1, CEIL(total::numeric / $5::int)::int)) AS current_page
      FROM stats
    )
    SELECT meta.total, meta.total_pages, meta.current_page,
           COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
               'id', page_rows.entry_id,
               'title', page_rows.title,
               'entry_type', page_rows.entry_type,
               'status', page_rows.entry_status,
               'updated_at', page_rows.updated_at,
               'data', page_rows.list_data,
               'directory_categories', page_rows.categories,
               'directory_category_text', page_rows.category_text,
               'company_stage', page_rows.company_stage
             ) ORDER BY page_rows.sort_key DESC, page_rows.title, page_rows.entry_id)
             FROM (
               SELECT directory.*
               FROM wiki_entry_directory_categories directory
               ${companyDirectoryProjectionWhereSql({ includeListFilters: true })}
               ORDER BY directory.sort_key DESC, directory.title, directory.entry_id
               LIMIT $5::int
               OFFSET (meta.current_page - 1) * $5::int
             ) page_rows
           ), '[]'::jsonb) AS entries,
           COALESCE((
             SELECT array_agg(DISTINCT NULLIF(BTRIM(directory.company_stage), ''))
             FROM wiki_entry_directory_categories directory
             ${companyDirectoryProjectionWhereSql({ includeListFilters: false })}
           ), '{}'::text[]) AS stages,
           COALESCE((
             SELECT array_agg(DISTINCT directory.category_level1)
             FROM wiki_entry_directory_categories directory
             ${companyDirectoryProjectionWhereSql({ includeListFilters: false })}
               AND NULLIF(BTRIM(directory.category_level1), '') IS NOT NULL
           ), '{}'::text[]) AS categories
    FROM meta
  `, [level1, level2, stageFilters, categoryFilters, limit, requestedPage]);
  const row = result.rows?.[0] || {};
  const total = Number(row.total || 0);
  const totalPages = Math.max(1, Number(row.total_pages || 1));
  const currentPage = Math.max(1, Number(row.current_page || 1));
  const filterOptions = {
    stages: (row.stages || []).map((value) => String(value || "未明确")).filter(Boolean).sort(compareCompanyStages),
    categories: sortCompanyCategories(row.categories || [], options.taxonomy)
  };
  return {
    type: "公司",
    route: { level1, level2, stageFilters, categoryFilters, page: currentPage, pageSize: limit, graphKey: "", graphLabel: "" },
    total,
    totalPages,
    currentPage,
    filterOptions,
    entries: (Array.isArray(row.entries) ? row.entries : []).map(rowToCompanyDirectoryEntry).filter(Boolean)
  };
}

function companyDirectoryProjectionWhereSql({ includeListFilters = false } = {}) {
  return `WHERE directory.entry_type = '公司'
    AND ($1::text = '' OR directory.category_level1 = $1::text)
    AND ($2::text = '' OR directory.category_level2 = $2::text)${includeListFilters ? `
    AND (cardinality($3::text[]) = 0 OR directory.company_stage = ANY($3::text[]))
    AND (cardinality($4::text[]) = 0 OR directory.category_level1 = ANY($4::text[]))` : ""}`;
}

function normalizeDirectoryFilterValues(value) {
  return Array.from(new Set((Array.isArray(value) ? value : []).map((item) => String(item || "").trim()).filter(Boolean))).sort();
}

function sortCompanyCategories(values = [], taxonomy = []) {
  const order = normalizeCompanyTaxonomy(taxonomy).map((item) => item.level1);
  return Array.from(new Set(values)).sort((a, b) => {
    const ai = order.indexOf(a);
    const bi = order.indexOf(b);
    if (ai >= 0 || bi >= 0) return (ai >= 0 ? ai : order.length) - (bi >= 0 ? bi : order.length);
    return String(a).localeCompare(String(b), "zh-Hans-CN");
  });
}

function compareCompanyStages(a, b) {
  const ai = getCompanyStageSortKey(a);
  const bi = getCompanyStageSortKey(b);
  if (ai.rank !== bi.rank) return ai.rank - bi.rank;
  if (ai.variant !== bi.variant) return ai.variant - bi.variant;
  return String(a).localeCompare(String(b), "zh-Hans-CN");
}

function getCompanyStageSortKey(value) {
  const stage = String(value || "").trim().replace(/\s+/g, "");
  const lower = stage.toLowerCase();
  const plusCount = (stage.match(/\+/g) || []).length;
  if (!stage || /未明确|未知|不明确/.test(stage)) return { rank: 1000, variant: 0 };
  if (/孵化/.test(stage)) return { rank: 5, variant: plusCount };
  if (/初创/.test(stage)) return { rank: 7, variant: plusCount };
  if (/早期/.test(stage) && !/商业化/.test(stage)) return { rank: 8, variant: plusCount };
  if (/种子/.test(stage)) return { rank: 10, variant: plusCount };
  if (/^首轮(?:融资)?$/.test(stage)) return { rank: 15, variant: plusCount };
  if (/天使/.test(stage)) return { rank: 20, variant: plusCount };
  const preRound = lower.match(/^pre-?([a-f])(\+*)轮?$/);
  if (preRound) return { rank: 30 + letterRoundIndex(preRound[1]) * 20, variant: preRound[2].length };
  const letterRound = lower.match(/^([a-f])(\+*)轮?$/);
  if (letterRound) return { rank: 40 + letterRoundIndex(letterRound[1]) * 20, variant: letterRound[2].length };
  const numberedLetterRound = lower.match(/^([a-f])(\d+)(\+*)轮?$/);
  if (numberedLetterRound) return { rank: 40 + letterRoundIndex(numberedLetterRound[1]) * 20, variant: Number(numberedLetterRound[2]) || 1 };
  if (/成长/.test(stage)) return { rank: 145, variant: plusCount };
  if (/战略/.test(stage)) return { rank: 150, variant: /轮/.test(stage) ? plusCount : (/融资/.test(stage) ? 10 : 11) };
  if (/pre-?ipo|上市前/.test(lower)) return { rank: 160, variant: plusCount };
  if (/^ipo轮?$/.test(lower)) return { rank: 165, variant: plusCount };
  if (/上市申请|递表|ipo申报|ipo.*受理|上市.*受理/.test(lower)) return { rank: 170, variant: /受理/.test(stage) ? 1 : 0 };
  if (/已上市/.test(stage)) return { rank: 180, variant: plusCount };
  if (/研发|临床|量产|商业化/.test(stage)) return { rank: 200, variant: plusCount };
  if (/融资|投资/.test(stage)) return { rank: 220, variant: plusCount };
  if (/新一轮/.test(stage)) return { rank: 225, variant: plusCount };
  return { rank: 900, variant: plusCount };
}

function letterRoundIndex(letter) {
  return Math.max(0, "abcdef".indexOf(String(letter || "").toLowerCase()));
}

function attachDirectoryCategoriesToEntry(entry = {}, row = {}) {
  if (!entry || typeof entry !== "object") return entry;
  const categories = normalizeCategoryPairs(row.directory_categories).slice(0, 1);
  const categoryText = formatCategoryText(categories) || String(row.directory_category_text || "");
  const directoryCategoryStatus = classificationStatusFromText(categoryText);
  if (!categories.length) {
    return {
      ...entry,
      directoryCategories: [],
      directoryCategoryText: categoryText,
      directoryCategoryStatus,
      directoryCategoryHash: row.directory_category_hash || ""
    };
  }
  const projectedEntry = projectCompanyInvestmentField(entry, categoryText);
  return {
    ...projectedEntry,
    directoryCategories: categories,
    directoryCategoryText: categoryText,
    directoryCategoryStatus,
    directoryCategoryHash: row.directory_category_hash || ""
  };
}

function rowToCompanyDirectoryEntry(row = {}) {
  const data = row.data && typeof row.data === "object" ? row.data : {};
  const categories = normalizeCategoryPairs(row.directory_categories).slice(0, 1);
  const categoryText = formatCategoryText(categories) || String(row.directory_category_text || "");
  const financingRounds = Array.isArray(data.companyIntroData?.financing?.rounds) ? data.companyIntroData.financing.rounds : [];
  const latestRound = getLatestFinancingRound(financingRounds) || {};
  const projectedStage = cleanBasicInfoFieldValue("公司阶段", row.company_stage || "");
  const directStage = cleanBasicInfoFieldValue("公司阶段", data.companyIntroData?.basicInfo?.["公司阶段"]
    || data.companyIntroData?.basicInfo?.fields?.["公司阶段"]
    || data.sections?.公司阶段
    || "");
  const latestStage = cleanBasicInfoFieldValue("公司阶段", latestRound.round || latestRound.stage || latestRound.轮次 || "");
  return {
    id: row.id || data.id || "",
    title: row.title || data.title || "",
    type: row.entry_type || data.type || "公司",
    status: row.status || data.status || "",
    summary: data.summary || "",
    aliases: Array.isArray(data.companyAliases) ? data.companyAliases : [],
    categoryText,
    investmentFieldText: categoryText,
    directoryCategoryStatus: classificationStatusFromText(categoryText),
    stage: projectedStage
      || directStage
      || latestStage
      || "",
    renderMode: data.renderMode || "",
    researchTemplate: data.researchTemplate || "",
    updatedAt: data.updatedAt || (row.updated_at ? new Date(row.updated_at).toISOString() : ""),
    ingestedAt: data.ingestedAt || "",
    createdAt: data.createdAt || ""
  };
}

function buildCompanyTaxonomySummaryFromRows(taxonomy = [], rows = []) {
  const normalizedTaxonomy = normalizeCompanyTaxonomy(taxonomy);
  const rowCategories = rows.map((row) => normalizeCategoryPairs(row.categories).slice(0, 1));
  return normalizedTaxonomy.map((category) => ({
    level1: category.level1,
    count: rowCategories.filter((categories) => categories.some((item) => item.level1 === category.level1)).length,
    level2: (category.level2 || []).map((name) => ({
      name,
      count: rowCategories.filter((categories) => categories.some((item) => item.level1 === category.level1 && item.level2 === name)).length
    }))
  }));
}

function buildPersonTaxonomySummaryFromRows(rows = []) {
  const map = new Map();
  for (const row of rows || []) {
    for (const item of normalizeCategoryPairs(row.categories)) {
      if (!item.level1) continue;
      if (!map.has(item.level1)) map.set(item.level1, new Map());
      const level2Map = map.get(item.level1);
      const level2 = item.level2 || "未明确领域";
      level2Map.set(level2, (level2Map.get(level2) || 0) + 1);
    }
  }
  return Array.from(map.entries())
    .map(([level1, level2Map]) => ({
      level1,
      count: Array.from(level2Map.values()).reduce((sum, count) => sum + count, 0),
      level2: Array.from(level2Map.entries()).map(([name, count]) => ({ name, count }))
    }))
    .sort((a, b) => b.count - a.count || a.level1.localeCompare(b.level1, "zh-Hans-CN"));
}

function normalizeCategoryPairs(value = []) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => ({
      level1: String(item?.level1 || "").trim(),
      level2: String(item?.level2 || "").trim()
    }))
    .filter((item) => item.level1);
}

function formatCategoryText(categories = []) {
  return (categories || [])
    .map((item) => [item.level1, item.level2].filter(Boolean).join(" / "))
    .filter(Boolean)
    .join("；");
}

function classificationStatusText(status = "missing") {
  return {
    pending: "待分类（处理中）",
    missing: "待分类（缺失）",
    stale: "分类待更新"
  }[status] || "";
}

function classificationStatusFromText(value = "") {
  const text = String(value || "");
  if (text === "待分类（处理中）") return "pending";
  if (text === "待分类（缺失）") return "missing";
  if (text === "分类待更新") return "stale";
  if (text === "其他 / 未明确领域") return "unclassified";
  return text ? "classified" : "missing";
}

module.exports = {
  readCompanyDirectoryTaxonomy,
  upsertEntryDirectoryCategoriesWithClient,
  syncEntryDirectoryCategoriesWithClient,
  rebuildEntryDirectoryCategoriesWithClient,
  readWikiDirectorySummaryWithClient,
  readWikiDirectoryCompanyRootPageWithClient,
  readWikiDirectoryCompanyPageWithClient,
  attachDirectoryCategoriesToEntry,
  normalizeCategoryPairs,
  formatCategoryText,
  classificationStatusFromText,
  classificationStatusText
};
