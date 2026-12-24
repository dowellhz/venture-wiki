CREATE TABLE IF NOT EXISTS wiki_us_company_directory_projections (
  company_id TEXT PRIMARY KEY REFERENCES wiki_us_companies(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  category_level1 TEXT NOT NULL DEFAULT '',
  category_level2 TEXT NOT NULL DEFAULT '',
  classification_method TEXT NOT NULL DEFAULT '',
  search_text TEXT NOT NULL DEFAULT '',
  list_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION build_wiki_us_company_directory_data(source JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'type', source->>'type',
    'nameEn', source->>'nameEn',
    'companyName', source->>'companyName',
    'description', source->>'description',
    'oneLinerZh', source->>'oneLinerZh',
    'descriptionZh', source->>'descriptionZh',
    'fundingRound', source->>'fundingRound',
    'fundingAmount', source->>'fundingAmount',
    'investors', source->'investors',
    'tags', source->'tags',
    'usCompanyNative', source->'usCompanyNative',
    'usCompanyStorageVersion', source->'usCompanyStorageVersion',
    'companyIntroData', jsonb_strip_nulls(jsonb_build_object(
      'basicInfo', source#>'{companyIntroData,basicInfo}',
      'basic', source#>'{companyIntroData,basic}',
      'financing', source#>'{companyIntroData,financing}',
      'funding', source#>'{companyIntroData,funding}'
    )),
    'sections', jsonb_strip_nulls(jsonb_build_object(
      '投资领域', source#>'{sections,投资领域}'
    )),
    'formattedSections', jsonb_strip_nulls(jsonb_build_object(
      '本轮融资', source#>'{formattedSections,本轮融资}',
      '融资历史', source#>'{formattedSections,融资历史}'
    )),
    'directoryProjection', true,
    'directoryCategoryText', source#>>'{directoryCategoryClassification,categories,0,level1}',
    'directoryCategoryLevel2', source#>>'{directoryCategoryClassification,categories,0,level2}',
    'directoryInvestmentFieldText', concat_ws(
      ' / ',
      NULLIF(source#>>'{directoryCategoryClassification,categories,0,level1}', ''),
      NULLIF(source#>>'{directoryCategoryClassification,categories,0,level2}', '')
    ),
    'directoryClassificationMethod', source#>>'{directoryCategoryClassification,method}'
  ));
$$;

CREATE OR REPLACE FUNCTION refresh_wiki_us_company_directory_projection()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  compact_data JSONB;
BEGIN
  compact_data := build_wiki_us_company_directory_data(NEW.data);
  INSERT INTO wiki_us_company_directory_projections (
    company_id, title, status, summary, website,
    category_level1, category_level2, classification_method,
    search_text, list_data, updated_at, created_at
  ) VALUES (
    NEW.id,
    NEW.title,
    NEW.status,
    NEW.summary,
    NEW.website,
    COALESCE(NEW.data#>>'{directoryCategoryClassification,categories,0,level1}', ''),
    COALESCE(NEW.data#>>'{directoryCategoryClassification,categories,0,level2}', ''),
    COALESCE(NEW.data#>>'{directoryCategoryClassification,method}', ''),
    lower(concat_ws(' ',
      NEW.title,
      NEW.summary,
      NEW.website,
      compact_data->>'nameEn',
      compact_data->>'companyName',
      compact_data->>'description',
      compact_data->>'oneLinerZh',
      compact_data->>'descriptionZh',
      compact_data->>'fundingRound',
      compact_data->>'fundingAmount',
      compact_data->'investors',
      compact_data->>'directoryCategoryText',
      compact_data->>'directoryInvestmentFieldText'
    )),
    compact_data,
    NEW.updated_at,
    NEW.created_at
  )
  ON CONFLICT (company_id) DO UPDATE SET
    title = EXCLUDED.title,
    status = EXCLUDED.status,
    summary = EXCLUDED.summary,
    website = EXCLUDED.website,
    category_level1 = EXCLUDED.category_level1,
    category_level2 = EXCLUDED.category_level2,
    classification_method = EXCLUDED.classification_method,
    search_text = EXCLUDED.search_text,
    list_data = EXCLUDED.list_data,
    updated_at = EXCLUDED.updated_at,
    created_at = EXCLUDED.created_at;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS wiki_us_company_directory_projection_sync ON wiki_us_companies;
CREATE TRIGGER wiki_us_company_directory_projection_sync
AFTER INSERT OR UPDATE OF title, status, summary, website, updated_at, created_at, data
ON wiki_us_companies
FOR EACH ROW
EXECUTE FUNCTION refresh_wiki_us_company_directory_projection();

WITH directory_rows AS MATERIALIZED (
  SELECT company.*,
         build_wiki_us_company_directory_data(company.data) AS compact_data
  FROM wiki_us_companies company
)
INSERT INTO wiki_us_company_directory_projections (
  company_id, title, status, summary, website,
  category_level1, category_level2, classification_method,
  search_text, list_data, updated_at, created_at
)
SELECT
  company.id,
  company.title,
  company.status,
  company.summary,
  company.website,
  COALESCE(company.compact_data->>'directoryCategoryText', ''),
  COALESCE(company.compact_data->>'directoryCategoryLevel2', ''),
  COALESCE(company.compact_data->>'directoryClassificationMethod', ''),
  lower(concat_ws(' ',
    company.title,
    company.summary,
    company.website,
    company.compact_data->>'nameEn',
    company.compact_data->>'companyName',
    company.compact_data->>'description',
    company.compact_data->>'oneLinerZh',
    company.compact_data->>'descriptionZh',
    company.compact_data->>'fundingRound',
    company.compact_data->>'fundingAmount',
    company.compact_data->'investors',
    company.compact_data->>'directoryCategoryText',
    company.compact_data->>'directoryInvestmentFieldText'
  )),
  company.compact_data,
  company.updated_at,
  company.created_at
FROM directory_rows company
ON CONFLICT (company_id) DO UPDATE SET
  title = EXCLUDED.title,
  status = EXCLUDED.status,
  summary = EXCLUDED.summary,
  website = EXCLUDED.website,
  category_level1 = EXCLUDED.category_level1,
  category_level2 = EXCLUDED.category_level2,
  classification_method = EXCLUDED.classification_method,
  search_text = EXCLUDED.search_text,
  list_data = EXCLUDED.list_data,
  updated_at = EXCLUDED.updated_at,
  created_at = EXCLUDED.created_at;

CREATE INDEX IF NOT EXISTS wiki_us_company_directory_page_idx
  ON wiki_us_company_directory_projections(updated_at DESC NULLS LAST, title, company_id);

CREATE INDEX IF NOT EXISTS wiki_us_company_directory_category_idx
  ON wiki_us_company_directory_projections(category_level1, updated_at DESC NULLS LAST, title, company_id);

CREATE INDEX IF NOT EXISTS wiki_us_company_directory_title_idx
  ON wiki_us_company_directory_projections(title, company_id);
