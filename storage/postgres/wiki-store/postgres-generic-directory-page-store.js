"use strict";

const { normalizeCategoryPairs, formatCategoryText } = require("../postgres-entry-directory-category-store.js");
const { resolvePersonCurrentRoleSummary } = require("../../../person/person-current-role-summary.js");

async function readWikiDirectoryPageWithClient(client, options = {}) {
  const type = String(options.type || "公司").trim() || "公司";
  const limit = Math.max(1, Math.min(100, Number.parseInt(options.pageSize, 10) || (type === "人物" ? 15 : 10)));
  const requestedPage = Math.max(1, Number.parseInt(options.page, 10) || 1);
  const level1 = String(options.level1 || "").trim();
  const level2 = String(options.level2 || "").trim();
  const relationEntryIds = Array.isArray(options.relationEntryIds)
    ? options.relationEntryIds.map((value) => String(value || "").trim()).filter(Boolean)
    : null;
  const contentType = type === "行业" && ["paper_analysis", "prospectus_analysis", "research_report"].includes(options.contentType)
    ? options.contentType
    : "";
  const result = await client.query(`
    WITH base AS (
      SELECT entry.id, entry.title,
             ${directoryContentTypeSql("entry")} AS content_type,
             COALESCE(entry.data->>'ingestedAt', entry.data->>'updatedAt', '') AS directory_sort_at
      FROM wiki_entries entry
      WHERE entry.entry_type = $1::text
        AND COALESCE(entry.status, '') <> '已归档'
        AND ($1::text <> '行业' OR $4::text[] IS NULL OR entry.id = ANY($4::text[]))
        AND ($1::text <> '人物' OR ($2::text = '' AND $3::text = '') OR EXISTS (
          SELECT 1
          FROM jsonb_array_elements(COALESCE(${personDirectoryCategoriesSql("entry")}, '[]'::jsonb)) category
          WHERE ($2::text = '' OR category->>'level1' = $2::text)
            AND ($3::text = '' OR category->>'level2' = $3::text)
        ))
    ), content_stats AS (
      SELECT content_type, COUNT(*)::int AS count FROM base
      WHERE $1::text = '行业'
      GROUP BY content_type
    ), filtered AS (
      SELECT * FROM base WHERE $5::text = '' OR content_type = $5::text
    ), stats AS (
      SELECT COUNT(*)::int AS total FROM filtered
    ), meta AS (
      SELECT total,
             GREATEST(1, CEIL(total::numeric / $6::int)::int) AS total_pages,
             LEAST($7::int, GREATEST(1, CEIL(total::numeric / $6::int)::int)) AS current_page
      FROM stats
    ), ranked_ids AS (
      SELECT filtered.id, filtered.content_type,
             ROW_NUMBER() OVER (ORDER BY filtered.directory_sort_at DESC, filtered.title, filtered.id) AS row_number
      FROM filtered
    ), page_ids AS (
      SELECT ranked_ids.* FROM ranked_ids CROSS JOIN meta
      WHERE ranked_ids.row_number > (meta.current_page - 1) * $6::int
        AND ranked_ids.row_number <= meta.current_page * $6::int
    ), page_rows AS (
      SELECT entry.id, entry.title, entry.entry_type, entry.status, entry.updated_at, entry.data,
             page_ids.content_type,
             ${personDirectoryCategoriesSql("entry")} AS person_categories,
             ${personCurrentRelationsSql("entry")} AS person_relations,
             page_ids.row_number
      FROM page_ids
      JOIN wiki_entries entry ON entry.id = page_ids.id
    )
    SELECT meta.total, meta.total_pages, meta.current_page,
           COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
               'id', page_rows.id, 'title', page_rows.title, 'entry_type', page_rows.entry_type,
               'status', page_rows.status, 'updated_at', page_rows.updated_at, 'data', page_rows.data,
               'content_type', page_rows.content_type, 'person_categories', page_rows.person_categories,
               'person_relations', page_rows.person_relations
             ) ORDER BY page_rows.row_number)
             FROM page_rows
           ), '[]'::jsonb) AS entries,
           COALESCE((SELECT jsonb_object_agg(content_type, count) FROM content_stats), '{}'::jsonb) AS content_type_counts
    FROM meta
  `, [type, level1, level2, relationEntryIds, contentType, limit, requestedPage]);
  const row = result.rows?.[0] || {};
  const currentPage = Math.max(1, Number(row.current_page || 1));
  return {
    type,
    route: {
      level1,
      level2,
      stageFilters: [],
      categoryFilters: [],
      page: currentPage,
      pageSize: limit,
      graphNodeType: String(options.graphNodeType || ""),
      graphKey: String(options.graphKey || ""),
      graphLabel: String(options.graphLabel || ""),
      contentType
    },
    total: Number(row.total || 0),
    totalPages: Math.max(1, Number(row.total_pages || 1)),
    currentPage,
    ...(type === "行业" ? { contentTypeCounts: normalizeIndustryContentTypeCounts(row.content_type_counts) } : {}),
    entries: (Array.isArray(row.entries) ? row.entries : []).map(rowToGenericDirectoryEntry).filter(Boolean)
  };
}

function directoryContentTypeSql(entryAlias = "entry") {
  return `CASE LOWER(COALESCE(
    NULLIF(${entryAlias}.data->>'researchTemplate', ''),
    NULLIF(${entryAlias}.data#>>'{researchPlan,template}', ''),
    NULLIF(${entryAlias}.data#>>'{data,contentType}', ''),
    NULLIF(${entryAlias}.data->>'contentType', ''),
    'research_report'
  ))
    WHEN 'paper_analysis' THEN 'paper_analysis'
    WHEN 'prospectus_analysis' THEN 'prospectus_analysis'
    ELSE 'research_report'
  END`;
}

function rowToGenericDirectoryEntry(row = {}) {
  const data = row.data && typeof row.data === "object" ? row.data : {};
  const type = row.entry_type || data.type || "";
  const personCategories = normalizeCategoryPairs(
    Array.isArray(row.person_categories) ? row.person_categories : data.personProfile?.industryCategories
  );
  const currentRole = type === "人物" ? resolvePersonCurrentRoleSummary(data) : {
    currentTitle: "",
    currentCompanies: []
  };
  const relationSummary = row.person_relations && typeof row.person_relations === "object"
    ? row.person_relations
    : {};
  const relationCompanies = Array.isArray(relationSummary.currentCompanies)
    ? relationSummary.currentCompanies
    : [];
  return {
    id: row.id || data.id || "",
    title: row.title || data.title || "",
    type,
    status: row.status || data.status || "",
    summary: data.summary || "",
    aliases: Array.isArray(data.companyAliases) ? data.companyAliases : [],
    categoryText: type === "人物" ? formatCategoryText(personCategories) : "",
    stage: "",
    renderMode: data.renderMode || "",
    researchTemplate: data.researchTemplate || "",
    ...(type === "行业" ? { contentType: row.content_type || "research_report" } : {}),
    currentTitle: String(relationSummary.currentTitle || currentRole.currentTitle || "").trim(),
    currentCompanies: Array.from(new Set([
      ...relationCompanies,
      ...currentRole.currentCompanies
    ].map((value) => String(value || "").trim()).filter(Boolean))),
    updatedAt: data.updatedAt || (row.updated_at ? new Date(row.updated_at).toISOString() : ""),
    ingestedAt: data.ingestedAt || "",
    createdAt: data.createdAt || ""
  };
}

function personCurrentRelationsSql(entryAlias = "entry") {
  return `CASE WHEN ${entryAlias}.entry_type = '人物' THEN COALESCE((
    SELECT jsonb_build_object(
      'currentTitle',
      COALESCE((
        array_agg(
          NULLIF(BTRIM(assertion.data->>'role'), '')
          ORDER BY
            CASE
              WHEN assertion.data->>'role' ~* '(^|[^A-Za-z])CEO([^A-Za-z]|$)|首席执行官' THEN 0
              WHEN assertion.predicate = 'person_founded_company' THEN 1
              ELSE 2
            END,
            LENGTH(COALESCE(assertion.data->>'role', ''))
        ) FILTER (WHERE NULLIF(BTRIM(assertion.data->>'role'), '') IS NOT NULL)
      )[1], ''),
      'currentCompanies',
      COALESCE(
        jsonb_agg(DISTINCT object.label) FILTER (WHERE NULLIF(BTRIM(object.label), '') IS NOT NULL),
        '[]'::jsonb
      )
    )
    FROM content_relation_assertions assertion
    JOIN content_relation_nodes subject ON subject.id = assertion.subject_node_id
    JOIN content_relation_nodes object ON object.id = assertion.object_node_id
    WHERE assertion.lifecycle_status = 'active'
      AND subject.lifecycle_status = 'active'
      AND object.lifecycle_status = 'active'
      AND subject.canonical_ref_type = 'wiki_entry'
      AND subject.canonical_ref_id <> ''
      AND subject.canonical_ref_id = ${entryAlias}.id
      AND subject.display_type = 'person'
      AND object.canonical_ref_type = 'wiki_entry'
      AND object.display_type = 'company'
      AND assertion.predicate IN (
        'person_current_role_at_company',
        'person_founded_company',
        'person_associated_with_company'
      )
  ), '{}'::jsonb) ELSE '{}'::jsonb END`;
}

function personDirectoryCategoriesSql(entryAlias = "entry") {
  return `CASE WHEN ${entryAlias}.entry_type = '人物' THEN
    CASE
      WHEN jsonb_typeof(${entryAlias}.data#>'{personProfile,industryCategories}') = 'array'
        AND jsonb_array_length(${entryAlias}.data#>'{personProfile,industryCategories}') > 0
      THEN ${entryAlias}.data#>'{personProfile,industryCategories}'
      ELSE COALESCE((
        SELECT jsonb_agg(ranked.value ORDER BY ranked.priority, ranked.level1, ranked.level2)
        FROM (
          SELECT DISTINCT
            category_item.value,
            category_item.value->>'level1' AS level1,
            category_item.value->>'level2' AS level2,
            CASE
              WHEN CONCAT_WS(
                ' ',
                company_entry.data#>>'{companyIntroData,basicInfo,投资领域}',
                company_entry.data#>>'{companyIntroData,basicInfo,所属行业}',
                company_entry.data#>>'{sections,投资领域}'
              ) ILIKE '%' || COALESCE(category_item.value->>'level2', '') || '%'
              THEN 0
              ELSE 1
            END AS priority
          FROM content_relation_assertions assertion
          JOIN content_relation_nodes subject ON subject.id = assertion.subject_node_id
          JOIN content_relation_nodes object ON object.id = assertion.object_node_id
          JOIN wiki_entry_directory_categories company_category
            ON company_category.entry_id = object.canonical_ref_id
           AND company_category.entry_type = '公司'
          JOIN wiki_entries company_entry ON company_entry.id = object.canonical_ref_id
          CROSS JOIN LATERAL jsonb_array_elements(COALESCE(company_category.categories, '[]'::jsonb)) category_item(value)
          WHERE assertion.lifecycle_status = 'active'
            AND subject.lifecycle_status = 'active'
            AND object.lifecycle_status = 'active'
            AND subject.canonical_ref_type = 'wiki_entry'
            AND subject.canonical_ref_id <> ''
            AND subject.canonical_ref_id = ${entryAlias}.id
            AND subject.display_type = 'person'
            AND object.canonical_ref_type = 'wiki_entry'
            AND object.display_type = 'company'
            AND assertion.predicate IN (
              'person_current_role_at_company',
              'person_founded_company',
              'person_associated_with_company'
            )
          ORDER BY priority, level1, level2
          LIMIT 2
        ) ranked
      ), '[]'::jsonb)
    END
  ELSE '[]'::jsonb END`;
}

function normalizeIndustryContentTypeCounts(value = {}) {
  return {
    research_report: Number(value?.research_report || 0),
    paper_analysis: Number(value?.paper_analysis || 0),
    prospectus_analysis: Number(value?.prospectus_analysis || 0)
  };
}

module.exports = {
  personDirectoryCategoriesSql,
  personCurrentRelationsSql,
  readWikiDirectoryPageWithClient
};
