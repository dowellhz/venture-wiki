"use strict";

// Only the ranking path uses this projection. Quality audits still need complete records.
// Unpack each large JSONB root once. Preserve nulls for the overseas duplicate tie-breaker.
const rankingColumns = `
  id jsonb, title jsonb, type jsonb, summary jsonb, stage jsonb,
  aliases jsonb, "companyAliases" jsonb, categories jsonb, sections jsonb, "companyIntroData" jsonb`;

const rankingFields = `
  'id', d.id, 'title', d.title, 'type', d.type, 'summary', d.summary, 'stage', d.stage,
  'aliases', d.aliases, 'companyAliases', d."companyAliases", 'categories', d.categories,
  'sections', CASE WHEN d.sections IS NOT NULL THEN jsonb_build_object(
    '核心业务', d.sections->'核心业务', '产品与服务', d.sections->'产品与服务',
    '公司定位', d.sections->'公司定位', '商业模式', d.sections->'商业模式',
    '投资领域', d.sections->'投资领域', '公司阶段', d.sections->'公司阶段',
    '竞争对手', d.sections->'竞争对手') END,
  'companyIntroData', CASE WHEN d."companyIntroData" IS NOT NULL THEN jsonb_build_object(
    'basicInfo', jsonb_build_object('公司阶段', d."companyIntroData"#>'{basicInfo,公司阶段}',
      '投资领域', d."companyIntroData"#>'{basicInfo,投资领域}'),
    'products', jsonb_build_object('content', d."companyIntroData"#>'{products,content}'),
    'positioning', jsonb_build_object('content', d."companyIntroData"#>'{positioning,content}'),
    'businessModel', jsonb_build_object('content', d."companyIntroData"#>'{businessModel,content}')) END`;

const companyRankingSql = `
  SELECT jsonb_build_object(${rankingFields}) AS data,
         category.categories AS directory_categories, category.category_text AS directory_category_text
  FROM wiki_entries entry
  LEFT JOIN wiki_entry_directory_categories category
    ON category.entry_id = entry.id AND category.entry_type = '公司'
  CROSS JOIN LATERAL jsonb_to_record(entry.data) AS d(${rankingColumns})
  WHERE entry.entry_type = '公司' AND entry.status = '已发布'
  ORDER BY entry.updated_at DESC NULLS LAST, entry.title, entry.id`;

// Evidence selection needs only the original field and link. Actual sources are fetched for ranked IDs.
function evidenceLinks(column) {
  return `(SELECT jsonb_agg(jsonb_build_object('field', item->'field',
          'sourceUrl', item->'sourceUrl', 'url', item->'url') ORDER BY ordinal)
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${column}) = 'array'
          THEN ${column} ELSE '[]'::jsonb END) WITH ORDINALITY AS evidence(item, ordinal))`;
}

const overseasRankingSql = `
  SELECT company.id, company.title, company.status, company.summary, company.website,
         company.updated_at, company.created_at,
         jsonb_build_object(${rankingFields},
           'companyName', d."companyName", 'nameEn', d."nameEn", 'website', d.website,
           'updatedAt', d."updatedAt", 'formattedSections', d."formattedSections" IS NOT NULL,
           'directoryCategoryClassification', jsonb_build_object(
             'categories', d."directoryCategoryClassification"->'categories'),
           'sourceEvidence', ${evidenceLinks('d."sourceEvidence"')},
           'fieldConfidence', ${evidenceLinks('d."fieldConfidence"')}
         ) AS data
  FROM wiki_us_companies company
  CROSS JOIN LATERAL jsonb_to_record(company.data) AS d(${rankingColumns},
    "companyName" jsonb, "nameEn" jsonb, website jsonb, "updatedAt" jsonb, "formattedSections" jsonb,
    "directoryCategoryClassification" jsonb, "sourceEvidence" jsonb, "fieldConfidence" jsonb)
  ORDER BY company.updated_at DESC NULLS LAST, company.title, company.id`;

module.exports = { companyRankingSql, overseasRankingSql };
