CREATE TABLE IF NOT EXISTS wiki_entries (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  entry_type TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ,
  content_hash TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_entry_directory_categories (
  entry_id TEXT PRIMARY KEY REFERENCES wiki_entries(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL DEFAULT '',
  taxonomy_hash TEXT NOT NULL DEFAULT '',
  categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  category_text TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_drafts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  draft_type TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ,
  content_hash TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_sources_core (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT '',
  uploader TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ,
  content_hash TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_source_processing_attempts (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  source_id TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  fetch_status TEXT NOT NULL DEFAULT 'pending',
  evaluation_status TEXT NOT NULL DEFAULT 'pending',
  adoption_status TEXT NOT NULL DEFAULT 'not_adopted',
  field_mappings JSONB NOT NULL DEFAULT '[]'::jsonb,
  lineage JSONB NOT NULL DEFAULT '{}'::jsonb,
  error TEXT NOT NULL DEFAULT '',
  retry_of TEXT NOT NULL DEFAULT '',
  attempt_no INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wiki_source_processing_attempts_owner_idx
  ON wiki_source_processing_attempts(owner_type, owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS wiki_company_similarity_feedback (
  ref_type TEXT NOT NULL DEFAULT 'wiki_entry',
  company_a_id TEXT NOT NULL,
  company_b_id TEXT NOT NULL,
  decision TEXT NOT NULL DEFAULT 'uncertain',
  reason TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (ref_type, company_a_id, company_b_id),
  CHECK (company_a_id <> company_b_id)
);

CREATE INDEX IF NOT EXISTS wiki_company_similarity_feedback_company_a_idx
  ON wiki_company_similarity_feedback(ref_type, company_a_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS wiki_company_similarity_feedback_company_b_idx
  ON wiki_company_similarity_feedback(ref_type, company_b_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS wiki_entity_watches (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  ref_type TEXT NOT NULL DEFAULT 'wiki_entry',
  ref_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  channels JSONB NOT NULL DEFAULT '["in_app"]'::jsonb,
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (actor, ref_type, ref_id)
);

CREATE INDEX IF NOT EXISTS wiki_entity_watches_actor_idx
  ON wiki_entity_watches(actor, updated_at DESC);

CREATE TABLE IF NOT EXISTS wiki_relation_feedback (
  id TEXT PRIMARY KEY,
  relation_id TEXT NOT NULL,
  owner_ref_type TEXT NOT NULL,
  owner_ref_id TEXT NOT NULL,
  decision TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'recorded',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (actor, relation_id)
);

CREATE INDEX IF NOT EXISTS wiki_relation_feedback_pending_idx
  ON wiki_relation_feedback(status, updated_at DESC);

CREATE INDEX IF NOT EXISTS wiki_relation_feedback_owner_idx
  ON wiki_relation_feedback(owner_ref_type, owner_ref_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS wiki_pipeline_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ,
  content_hash TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_app_state (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  content_hash TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_weekly_financing_subscriptions (
  email TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'active',
  source TEXT NOT NULL DEFAULT 'weekly-financing',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  unsubscribed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS wiki_entry_versions (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL DEFAULT '',
  version_no INTEGER NOT NULL DEFAULT 0,
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  diff JSONB,
  reason TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_industry_reports (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL UNIQUE DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  research_template TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  report_ref TEXT NOT NULL DEFAULT '',
  report_preview TEXT NOT NULL DEFAULT '',
  report_bytes INTEGER NOT NULL DEFAULT 0,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS industry_papers (
  id TEXT PRIMARY KEY,
  industry_entry_id TEXT NOT NULL DEFAULT '',
  final_entry_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  authors JSONB NOT NULL DEFAULT '[]'::jsonb,
  institutions JSONB NOT NULL DEFAULT '[]'::jsonb,
  publication_year TEXT NOT NULL DEFAULT '',
  doi TEXT NOT NULL DEFAULT '',
  arxiv_id TEXT NOT NULL DEFAULT '',
  venue TEXT NOT NULL DEFAULT '',
  citation_count INTEGER NOT NULL DEFAULT 0,
  citation_source TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  failure_reason TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS industry_paper_sources (
  id TEXT PRIMARY KEY,
  paper_id TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT '',
  original_url TEXT NOT NULL DEFAULT '',
  resolved_url TEXT NOT NULL DEFAULT '',
  pdf_ref TEXT NOT NULL DEFAULT '',
  parsed_text_ref TEXT NOT NULL DEFAULT '',
  file_bytes INTEGER NOT NULL DEFAULT 0,
  page_count INTEGER NOT NULL DEFAULT 0,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wiki_audit_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL DEFAULT '',
  event_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  detail JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS wiki_events (
  id BIGSERIAL PRIMARY KEY,
  aggregate_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (aggregate_id, version)
);

CREATE TABLE IF NOT EXISTS wiki_batch_ingest_items (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  uploader TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT '',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  progress JSONB NOT NULL DEFAULT '{}'::jsonb,
  progress_events JSONB NOT NULL DEFAULT '[]'::jsonb,
  error TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS wiki_jobs (
  id TEXT PRIMARY KEY,
  job_type TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  checkpoint JSONB,
  progress JSONB,
  progress_events JSONB NOT NULL DEFAULT '[]'::jsonb,
  result JSONB,
  error TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  heartbeat_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  shutdown_at TIMESTAMPTZ,
  shutdown_reason TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS wiki_lint_findings (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  fingerprint TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS wiki_lint_executions (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS wiki_lint_runs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS wiki_financing_radar_candidates (
  candidate_key TEXT PRIMARY KEY,
  company_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  auto_ingest_status TEXT NOT NULL DEFAULT '',
  financing_date TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ,
  sort_order INTEGER NOT NULL DEFAULT 0,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS wiki_financing_radar_runs (
  run_key TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  sort_order INTEGER NOT NULL DEFAULT 0,
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS wiki_financing_radar_notify_claims (
  notify_key TEXT PRIMARY KEY,
  job_id TEXT NOT NULL DEFAULT '',
  company_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'notifying',
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notify_result JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS research_graph_nodes (
  id TEXT PRIMARY KEY,
  node_type TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  normalized_key TEXT NOT NULL DEFAULT '',
  entry_id TEXT,
  source_id TEXT,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS research_graph_edges (
  id TEXT PRIMARY KEY,
  edge_type TEXT NOT NULL DEFAULT '',
  from_node_id TEXT NOT NULL DEFAULT '',
  to_node_id TEXT NOT NULL DEFAULT '',
  report_entry_id TEXT NOT NULL DEFAULT '',
  source_id TEXT NOT NULL DEFAULT '',
  confidence NUMERIC,
  evidence_text TEXT NOT NULL DEFAULT '',
  extractor_version TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS research_graph_mentions (
  id TEXT PRIMARY KEY,
  node_id TEXT NOT NULL DEFAULT '',
  report_entry_id TEXT NOT NULL DEFAULT '',
  source_id TEXT,
  section TEXT NOT NULL DEFAULT '',
  mention_text TEXT NOT NULL DEFAULT '',
  evidence_text TEXT NOT NULL DEFAULT '',
  start_offset INTEGER,
  end_offset INTEGER,
  confidence NUMERIC,
  extractor_version TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS content_relation_nodes (
  id TEXT PRIMARY KEY,
  display_type TEXT NOT NULL DEFAULT '',
  canonical_ref_type TEXT NOT NULL DEFAULT '',
  canonical_ref_id TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  normalized_key TEXT NOT NULL DEFAULT '',
  resolution_status TEXT NOT NULL DEFAULT 'resolved',
  lifecycle_status TEXT NOT NULL DEFAULT 'active',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS content_relation_node_aliases (
  id TEXT PRIMARY KEY,
  node_id TEXT NOT NULL REFERENCES content_relation_nodes(id) ON DELETE CASCADE,
  alias TEXT NOT NULL DEFAULT '',
  normalized_alias TEXT NOT NULL DEFAULT '',
  locale TEXT NOT NULL DEFAULT '',
  alias_type TEXT NOT NULL DEFAULT '',
  source_kind TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS content_relation_assertions (
  id TEXT PRIMARY KEY,
  subject_node_id TEXT NOT NULL REFERENCES content_relation_nodes(id),
  predicate TEXT NOT NULL DEFAULT '',
  object_node_id TEXT NOT NULL REFERENCES content_relation_nodes(id),
  owner_type TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  projector_key TEXT NOT NULL DEFAULT '',
  source_revision TEXT NOT NULL DEFAULT '',
  trust_tier TEXT NOT NULL DEFAULT '',
  acceptance_mode TEXT NOT NULL DEFAULT '',
  lifecycle_status TEXT NOT NULL DEFAULT 'active',
  confidence NUMERIC,
  valid_from TIMESTAMPTZ,
  valid_to TIMESTAMPTZ,
  scope_key TEXT NOT NULL DEFAULT '',
  extractor_version TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS content_relation_evidence (
  id TEXT PRIMARY KEY,
  assertion_id TEXT NOT NULL REFERENCES content_relation_assertions(id) ON DELETE CASCADE,
  evidence_type TEXT NOT NULL DEFAULT '',
  source_id TEXT NOT NULL DEFAULT '',
  entry_id TEXT NOT NULL DEFAULT '',
  section TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  quote TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL DEFAULT '',
  source_strength TEXT NOT NULL DEFAULT '',
  lifecycle_status TEXT NOT NULL DEFAULT 'active',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE content_relation_evidence
  ADD COLUMN IF NOT EXISTS lifecycle_status TEXT NOT NULL DEFAULT 'active';

CREATE TABLE IF NOT EXISTS content_relation_candidates (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  projector_key TEXT NOT NULL DEFAULT '',
  predicate TEXT NOT NULL DEFAULT '',
  candidate_type TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  source_revision TEXT NOT NULL DEFAULT '',
  proposed_assertion JSONB NOT NULL DEFAULT '{}'::jsonb,
  resolution_candidates JSONB NOT NULL DEFAULT '[]'::jsonb,
  reason TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE content_relation_candidates
  ADD COLUMN IF NOT EXISTS owner_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS owner_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS projector_key TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS predicate TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS content_relation_projection_runs (
  id BIGSERIAL PRIMARY KEY,
  owner_type TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  projector_key TEXT NOT NULL DEFAULT '',
  source_revision TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  projected_at TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_type, owner_id, projector_key)
);

CREATE TABLE IF NOT EXISTS content_relation_projection_tasks (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  projector_key TEXT NOT NULL DEFAULT '',
  source_revision TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ,
  error TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wiki_entries_type_status_idx
  ON wiki_entries(entry_type, status);

CREATE INDEX IF NOT EXISTS wiki_entries_type_title_idx
  ON wiki_entries(entry_type, title);

CREATE INDEX IF NOT EXISTS wiki_entries_title_idx
  ON wiki_entries(title);

CREATE INDEX IF NOT EXISTS wiki_entries_company_aliases_gin_idx
  ON wiki_entries USING GIN ((COALESCE(data->'companyAliases', '[]'::jsonb)));

CREATE INDEX IF NOT EXISTS wiki_entries_aliases_gin_idx
  ON wiki_entries USING GIN ((COALESCE(data->'aliases', '[]'::jsonb)));

CREATE INDEX IF NOT EXISTS wiki_entry_directory_categories_type_idx
  ON wiki_entry_directory_categories(entry_type);

CREATE INDEX IF NOT EXISTS wiki_entry_directory_categories_categories_gin_idx
  ON wiki_entry_directory_categories USING GIN (categories jsonb_path_ops)
  WHERE entry_type = '公司';

CREATE INDEX IF NOT EXISTS wiki_entries_company_stage_v2_idx
  ON wiki_entries ((COALESCE(
    NULLIF(BTRIM(data#>>'{companyIntroData,basicInfo,公司阶段}'), ''),
    NULLIF(BTRIM(data#>>'{companyIntroData,basicInfo,fields,公司阶段}'), ''),
    NULLIF(BTRIM(data#>>'{sections,公司阶段}'), ''),
    NULLIF(BTRIM(data#>>'{companyIntroData,financing,rounds,-1,round}'), ''),
    NULLIF(BTRIM(data#>>'{companyIntroData,financing,rounds,-1,stage}'), ''),
    NULLIF(BTRIM(data#>>'{companyIntroData,financing,rounds,-1,轮次}'), ''),
    '未明确'
  )))
  WHERE entry_type = '公司';

CREATE INDEX IF NOT EXISTS wiki_drafts_type_idx
  ON wiki_drafts(draft_type);

CREATE INDEX IF NOT EXISTS wiki_sources_core_type_idx
  ON wiki_sources_core(source_type);

CREATE INDEX IF NOT EXISTS wiki_entry_versions_entry_idx
  ON wiki_entry_versions(entry_id, version_no DESC);

CREATE INDEX IF NOT EXISTS wiki_entry_versions_created_idx
  ON wiki_entry_versions(entry_id, created_at DESC);

CREATE INDEX IF NOT EXISTS wiki_industry_reports_entry_idx
  ON wiki_industry_reports(entry_id);

CREATE INDEX IF NOT EXISTS wiki_industry_reports_template_idx
  ON wiki_industry_reports(research_template);

CREATE INDEX IF NOT EXISTS industry_papers_industry_idx
  ON industry_papers(industry_entry_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS industry_papers_final_entry_idx
  ON industry_papers(final_entry_id);

CREATE INDEX IF NOT EXISTS industry_papers_status_idx
  ON industry_papers(status, updated_at DESC);

CREATE INDEX IF NOT EXISTS industry_paper_sources_paper_idx
  ON industry_paper_sources(paper_id, created_at);

CREATE INDEX IF NOT EXISTS wiki_audit_events_at_idx
  ON wiki_audit_events(event_at DESC);

CREATE INDEX IF NOT EXISTS wiki_audit_events_type_at_idx
  ON wiki_audit_events(event_type, event_at DESC);

CREATE INDEX IF NOT EXISTS wiki_audit_events_type_at_id_idx
  ON wiki_audit_events(event_type, event_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS wiki_events_aggregate_version_idx
  ON wiki_events(aggregate_id, version);

CREATE INDEX IF NOT EXISTS wiki_events_type_created_idx
  ON wiki_events(event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS wiki_batch_ingest_items_batch_idx
  ON wiki_batch_ingest_items(batch_id, created_at);

CREATE INDEX IF NOT EXISTS wiki_batch_ingest_items_status_idx
  ON wiki_batch_ingest_items(status, created_at);

CREATE INDEX IF NOT EXISTS wiki_jobs_status_updated_idx
  ON wiki_jobs(status, updated_at DESC);

CREATE INDEX IF NOT EXISTS wiki_jobs_updated_id_idx
  ON wiki_jobs(updated_at DESC, id);

CREATE INDEX IF NOT EXISTS wiki_jobs_type_status_idx
  ON wiki_jobs(job_type, status);

CREATE INDEX IF NOT EXISTS wiki_lint_findings_status_updated_idx
  ON wiki_lint_findings(status, updated_at DESC);

CREATE INDEX IF NOT EXISTS wiki_lint_findings_target_idx
  ON wiki_lint_findings(target_type, target_id);

CREATE INDEX IF NOT EXISTS wiki_lint_executions_started_idx
  ON wiki_lint_executions(started_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS wiki_lint_runs_started_idx
  ON wiki_lint_runs(started_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS wiki_financing_radar_candidates_status_idx
  ON wiki_financing_radar_candidates(status, auto_ingest_status, sort_order);

CREATE INDEX IF NOT EXISTS wiki_financing_radar_candidates_sort_updated_idx
  ON wiki_financing_radar_candidates(sort_order, updated_at DESC NULLS LAST, candidate_key);

CREATE INDEX IF NOT EXISTS wiki_financing_radar_candidates_company_idx
  ON wiki_financing_radar_candidates(company_name);

CREATE INDEX IF NOT EXISTS wiki_financing_radar_runs_started_idx
  ON wiki_financing_radar_runs(started_at DESC NULLS LAST);

CREATE UNIQUE INDEX IF NOT EXISTS wiki_financing_radar_notify_claims_job_idx
  ON wiki_financing_radar_notify_claims(job_id)
  WHERE job_id <> '';

CREATE UNIQUE INDEX IF NOT EXISTS wiki_financing_radar_notify_claims_company_idx
  ON wiki_financing_radar_notify_claims(company_key)
  WHERE company_key <> '';

CREATE INDEX IF NOT EXISTS wiki_financing_radar_notify_claims_updated_idx
  ON wiki_financing_radar_notify_claims(updated_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS research_graph_nodes_type_key_idx
  ON research_graph_nodes(node_type, normalized_key);

CREATE INDEX IF NOT EXISTS research_graph_nodes_entry_idx
  ON research_graph_nodes(entry_id);

CREATE INDEX IF NOT EXISTS research_graph_nodes_source_idx
  ON research_graph_nodes(source_id);

CREATE UNIQUE INDEX IF NOT EXISTS research_graph_edges_unique_report_idx
  ON research_graph_edges(edge_type, from_node_id, to_node_id, report_entry_id);

CREATE INDEX IF NOT EXISTS research_graph_edges_from_idx
  ON research_graph_edges(from_node_id);

CREATE INDEX IF NOT EXISTS research_graph_edges_to_idx
  ON research_graph_edges(to_node_id);

CREATE INDEX IF NOT EXISTS research_graph_edges_report_idx
  ON research_graph_edges(report_entry_id);

CREATE INDEX IF NOT EXISTS research_graph_edges_source_idx
  ON research_graph_edges(source_id);

CREATE INDEX IF NOT EXISTS research_graph_mentions_node_idx
  ON research_graph_mentions(node_id);

CREATE INDEX IF NOT EXISTS research_graph_mentions_report_idx
  ON research_graph_mentions(report_entry_id);

CREATE UNIQUE INDEX IF NOT EXISTS content_relation_nodes_canonical_ref_idx
  ON content_relation_nodes(canonical_ref_type, canonical_ref_id)
  WHERE canonical_ref_type <> '' AND canonical_ref_id <> '';

CREATE UNIQUE INDEX IF NOT EXISTS content_relation_nodes_concept_idx
  ON content_relation_nodes(display_type, normalized_key)
  WHERE canonical_ref_type = '' AND normalized_key <> '';

CREATE INDEX IF NOT EXISTS content_relation_node_aliases_lookup_idx
  ON content_relation_node_aliases(normalized_alias, node_id);

CREATE UNIQUE INDEX IF NOT EXISTS content_relation_assertions_owner_relation_idx
  ON content_relation_assertions(
    owner_type, owner_id, projector_key, subject_node_id, predicate, object_node_id, scope_key
  );

CREATE INDEX IF NOT EXISTS content_relation_assertions_subject_idx
  ON content_relation_assertions(subject_node_id, lifecycle_status, predicate);

CREATE INDEX IF NOT EXISTS content_relation_assertions_object_idx
  ON content_relation_assertions(object_node_id, lifecycle_status, predicate);

CREATE INDEX IF NOT EXISTS content_relation_evidence_assertion_idx
  ON content_relation_evidence(assertion_id);

CREATE INDEX IF NOT EXISTS content_relation_evidence_source_idx
  ON content_relation_evidence(source_id, lifecycle_status);

CREATE INDEX IF NOT EXISTS content_relation_candidates_status_idx
  ON content_relation_candidates(status, updated_at DESC);

CREATE INDEX IF NOT EXISTS content_relation_candidates_owner_idx
  ON content_relation_candidates(owner_type, owner_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS content_relation_projection_tasks_runnable_idx
  ON content_relation_projection_tasks(status, next_attempt_at, updated_at);

CREATE UNIQUE INDEX IF NOT EXISTS content_relation_projection_tasks_owner_projector_idx
  ON content_relation_projection_tasks(owner_type, owner_id, projector_key);
