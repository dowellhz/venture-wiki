ALTER TABLE wiki_entry_directory_categories
  ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS entry_status TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS category_level1 TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS category_level2 TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS company_stage TEXT NOT NULL DEFAULT '未明确',
  ADD COLUMN IF NOT EXISTS sort_key TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS list_data JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE wiki_entry_directory_categories directory
SET title = entry.title,
    entry_status = entry.status,
    category_level1 = COALESCE(directory.categories->0->>'level1', ''),
    category_level2 = COALESCE(directory.categories->0->>'level2', ''),
    company_stage = COALESCE(
      NULLIF(SUBSTRING(BTRIM(COALESCE(entry.data#>>'{companyIntroData,basicInfo,公司阶段}', '')) FROM '(?i)(Pre-Seed轮|种子[+]{0,3}轮|天使[+]{0,3}轮|Pre-[A-J][+]{0,3}轮|[A-J][+]{0,3}轮|pre-IPO轮|IPO轮|战略[+]{0,3}轮|上市申请阶段|已上市|连续多轮|多轮融资)'), ''),
      NULLIF(SUBSTRING(BTRIM(COALESCE(entry.data#>>'{companyIntroData,basicInfo,fields,公司阶段}', '')) FROM '(?i)(Pre-Seed轮|种子[+]{0,3}轮|天使[+]{0,3}轮|Pre-[A-J][+]{0,3}轮|[A-J][+]{0,3}轮|pre-IPO轮|IPO轮|战略[+]{0,3}轮|上市申请阶段|已上市|连续多轮|多轮融资)'), ''),
      NULLIF(SUBSTRING(BTRIM(COALESCE(entry.data#>>'{sections,公司阶段}', '')) FROM '(?i)(Pre-Seed轮|种子[+]{0,3}轮|天使[+]{0,3}轮|Pre-[A-J][+]{0,3}轮|[A-J][+]{0,3}轮|pre-IPO轮|IPO轮|战略[+]{0,3}轮|上市申请阶段|已上市|连续多轮|多轮融资)'), ''),
      latest_round.stage,
      '未明确'
    ),
    sort_key = COALESCE(entry.data->>'ingestedAt', entry.data->>'updatedAt', ''),
    list_data = jsonb_build_object(
      'summary', COALESCE(entry.data->>'summary', ''),
      'companyAliases', CASE
        WHEN jsonb_typeof(entry.data->'companyAliases') = 'array' THEN entry.data->'companyAliases'
        ELSE '[]'::jsonb
      END,
      'renderMode', COALESCE(entry.data->>'renderMode', ''),
      'researchTemplate', COALESCE(entry.data->>'researchTemplate', ''),
      'updatedAt', COALESCE(entry.data->>'updatedAt', ''),
      'ingestedAt', COALESCE(entry.data->>'ingestedAt', ''),
      'createdAt', COALESCE(entry.data->>'createdAt', '')
    ),
    updated_at = now()
FROM wiki_entries entry
LEFT JOIN LATERAL (
  SELECT NULLIF(SUBSTRING(BTRIM(COALESCE(item->>'round', item->>'stage', item->>'轮次', '')) FROM '(?i)(Pre-Seed轮|种子[+]{0,3}轮|天使[+]{0,3}轮|Pre-[A-J][+]{0,3}轮|[A-J][+]{0,3}轮|pre-IPO轮|IPO轮|战略[+]{0,3}轮|上市申请阶段|已上市|连续多轮|多轮融资)'), '') AS stage
  FROM jsonb_array_elements(COALESCE(entry.data#>'{companyIntroData,financing,rounds}', '[]'::jsonb))
    WITH ORDINALITY AS financing(item, position)
  WHERE NULLIF(SUBSTRING(BTRIM(COALESCE(item->>'round', item->>'stage', item->>'轮次', '')) FROM '(?i)(Pre-Seed轮|种子[+]{0,3}轮|天使[+]{0,3}轮|Pre-[A-J][+]{0,3}轮|[A-J][+]{0,3}轮|pre-IPO轮|IPO轮|战略[+]{0,3}轮|上市申请阶段|已上市|连续多轮|多轮融资)'), '') IS NOT NULL
  ORDER BY
    COALESCE(NULLIF(SUBSTRING(COALESCE(item->>'date', item->>'time', item->>'时间', '') FROM '(19[0-9]{2}|20[0-9]{2})'), '')::int, 0) DESC,
    COALESCE(NULLIF(REGEXP_REPLACE(COALESCE(item->>'date', item->>'time', item->>'时间', ''), '[^0-9]', '', 'g'), '')::numeric, 0) DESC,
    position DESC
  LIMIT 1
) latest_round ON TRUE
WHERE directory.entry_id = entry.id
  AND directory.entry_type = '公司';

CREATE INDEX IF NOT EXISTS wiki_entry_directory_categories_page_idx
  ON wiki_entry_directory_categories(entry_type, sort_key DESC, title, entry_id);

CREATE INDEX IF NOT EXISTS wiki_entry_directory_categories_category_lookup_idx
  ON wiki_entry_directory_categories(entry_type, category_level1, category_level2);

CREATE INDEX IF NOT EXISTS wiki_entry_directory_categories_stage_lookup_idx
  ON wiki_entry_directory_categories(entry_type, company_stage);
