"use strict";

const MIGRATION_SOURCES = Object.freeze([
  Object.freeze({
    id: "202607190001_core_baseline",
    description: "Freeze the existing Enterprise Wiki core schema as the migration baseline",
    relativePath: "sql/postgres-wiki-core.sql",
    checksum: "070e66c26ae0c8d25a8c0913eb09e64bbf9bd98ce29cfb2138c95c209656f547"
  }),
  Object.freeze({
    id: "202607190002_us_company_baseline",
    description: "Freeze the existing US company schema as the migration baseline",
    relativePath: "sql/postgres-us-company.sql",
    checksum: "6e38f83e7f57be87acf95a3ac234f51e0946cc8dc6e402e036b7b730f1a961f1"
  }),
  Object.freeze({
    id: "202607190003_vector_baseline",
    description: "Freeze the existing pgvector document index schema as the migration baseline",
    relativePath: "sql/postgres-vector-index.sql",
    checksum: "75fc469dfa969fa0e0d35c3bbe339cfac24aec8b494504714bf64330628f33d6"
  }),
  Object.freeze({
    id: "202607190004_legal_document_baseline",
    description: "Freeze the existing legal document schema as the migration baseline",
    relativePath: "sql/postgres-legal-document.sql",
    checksum: "2e44ff91ab64bc39bcf146668912fc8c0bf6b90e4ede1a908f712debd899d7ea"
  }),
  Object.freeze({
    id: "202607190005_us_company_discovery_events",
    description: "Add append-only overseas company discovery event storage",
    relativePath: "sql/migrations/202607190005_us_company_discovery_events.sql",
    checksum: "313a3dc6e6ebdacbfa6b1c6ba7d505976219fcb2d3794e3722be16f6e541916a"
  }),
  Object.freeze({
    id: "202607190006_us_company_entity_candidates",
    description: "Add unresolved overseas company entity candidate aggregation",
    relativePath: "sql/migrations/202607190006_us_company_entity_candidates.sql",
    checksum: "65752258bb520a15a3bed1481ac7f9fb20324f81f56253229ddbc56de8324393"
  }),
  Object.freeze({
    id: "202607190007_us_company_discovery_query_ledger",
    description: "Track overseas discovery query coverage, yield and failures",
    relativePath: "sql/migrations/202607190007_us_company_discovery_query_ledger.sql",
    checksum: "95d4d2a016b9d08e68691473ae86b97e53e4f5d32cf99ea753c7830457392c97"
  }),
  Object.freeze({
    id: "202607190008_us_company_discovery_source_health",
    description: "Track overseas discovery source health, yield and retry cooldown",
    relativePath: "sql/migrations/202607190008_us_company_discovery_source_health.sql",
    checksum: "0619a486281b9f577e0ee47aec1ef4bc6c5fd15d18da3dae1e64b95c8a677de5"
  }),
  Object.freeze({
    id: "202607200001_meeting_prep_briefs",
    description: "Add versioned meeting preparation research briefs",
    relativePath: "sql/migrations/202607200001_meeting_prep_briefs.sql",
    checksum: "4d1ab276cbef126702b0cfe16fd1ffd4ea70f028af92778aad7f9f089630011c"
  }),
  Object.freeze({
    id: "202607200002_token_usage_totals",
    description: "Persist monotonic token usage totals independently from audit retention",
    relativePath: "sql/migrations/202607200002_token_usage_totals.sql",
    checksum: "1ba3c0ccc6ef0ed8c3b2cb64e13dc6b5350dd0e6e400656b5c366af3f0ac1894"
  }),
  Object.freeze({
    id: "202607210001_source_reference_indexes",
    description: "Index entry and draft source references for conditional vector cleanup",
    relativePath: "sql/migrations/202607210001_source_reference_indexes.sql",
    checksum: "5db55db095c6f8240f8a9b2c47f8e553a14168b47c29ed4fb54a6363130deaa9"
  }),
  Object.freeze({
    id: "202607210002_industry_prospectus_analysis",
    description: "Add Hong Kong IPO prospectus analysis tasks and source evidence",
    relativePath: "sql/migrations/202607210002_industry_prospectus_analysis.sql",
    checksum: "dcc40f5a7b095e653edbc1c4b634c569e451c463ae95532d3704ca00feaecb86"
  }),
  Object.freeze({
    id: "202607220001_industry_prospectus_research_dossiers",
    description: "Persist structured IPO claims, evidence, technical artifacts, peers and valuation scenarios",
    relativePath: "sql/migrations/202607220001_industry_prospectus_research_dossiers.sql",
    checksum: "1a323affa3a67ddadc8054ee5b5c9094e222cdd0c9bf55ce4c1500be7fb6a21e"
  }),
  Object.freeze({
    id: "202607230001_wiki_job_leases",
    description: "Add versioned leases and explicit outcomes to persisted background jobs",
    relativePath: "sql/migrations/202607230001_wiki_job_leases.sql",
    checksum: "fcdf47548e20309e23daac9229bce105807f8a8f9fda46439dcf2a88670be97a"
  }),
  Object.freeze({
    id: "202607240001_industry_prospectus_market_inference",
    description: "Stop defaulting prospectus tasks to Hong Kong before document market inference",
    relativePath: "sql/migrations/202607240001_industry_prospectus_market_inference.sql",
    checksum: "9bf886e1ff06a5dc7c77aeff2a843525edd57028437443d8d029cd02b0c35aae"
  }),
  Object.freeze({
    id: "202607290001_meeting_sum_reports",
    description: "Add versioned meeting-derived company research reports",
    relativePath: "sql/migrations/202607290001_meeting_sum_reports.sql",
    checksum: "b18952752fcd1fa401d2c51ae5c135946de21cda2f0097304603b95ebfff028d"
  }),
  Object.freeze({
    id: "202607300001_web_page_corpus",
    description: "Persist reusable full-text web page fetches and quality metadata",
    relativePath: "sql/migrations/202607300001_web_page_corpus.sql",
    checksum: "9d27673e0155f4cd2ebdff29817c008bb203e910d3226ea51bddd74c077369fb"
  }),
  Object.freeze({
    id: "202607310001_content_recommendations",
    description: "Persist versioned materialized recommendations and rebuild tasks",
    relativePath: "sql/migrations/202607310001_content_recommendations.sql",
    checksum: "ee3d2e4dd8a80831c442b1b77a24a2cd428b7f5899adff674f2087898b253a0c"
  }),
  Object.freeze({
    id: "202607310002_batch_ingest_recent_index",
    description: "Index recent batch ingestion activity for bounded operation-console reads",
    relativePath: "sql/migrations/202607310002_batch_ingest_recent_index.sql",
    checksum: "22e7f28783749a28965ad4391f84d13a2b4f03c718f5f86eb1919b3469934f5d"
  }),
  Object.freeze({
    id: "202608010001_financing_radar_candidate_work_items",
    description: "Add versioned leases and checkpoints to financing radar candidates",
    relativePath: "sql/migrations/202608010001_financing_radar_candidate_work_items.sql",
    checksum: "df26db842a9c031bb0b4babbbfc161a62ed5e86cb1327393ff6c9401206cf41b"
  }),
  Object.freeze({
    id: "202608010002_financing_radar_work_projection_consistency",
    description: "Align terminal financing radar work projections and update timestamps",
    relativePath: "sql/migrations/202608010002_financing_radar_work_projection_consistency.sql",
    checksum: "c065ff8978ad9ee281c54ccd863398b5b89335a845d8c1d334698b472d6413c0"
  }),
  Object.freeze({
    id: "202608010003_knowledge_gap_work_items",
    description: "Persist deduplicated QA evidence gaps as actionable work items",
    relativePath: "sql/migrations/202608010003_knowledge_gap_work_items.sql",
    checksum: "435a070244b1d3aaae90e6ce2c3c287d75246b17ecfd24ca945f343dff61ecd3"
  }),
  Object.freeze({
    id: "202608010004_web_corpus_frontier",
    description: "Add durable discovery, lease and retry state to the reusable web corpus",
    relativePath: "sql/migrations/202608010004_web_corpus_frontier.sql",
    checksum: "aff983cfd1c0e0090fe05c1e19e20389ab28b3998aa7c027aad283b66614a38c"
  }),
  Object.freeze({
    id: "202608020001_entry_presentation_artifacts",
    description: "Persist versioned entry presentation plans and PPTX artifact metadata",
    relativePath: "sql/migrations/202608020001_entry_presentation_artifacts.sql",
    checksum: "727abbcb1db4779959a0449d6c8ef04eee763e4962efbd7c713167462e1d0a01"
  }),
  Object.freeze({
    id: "202608020002_financing_topic_classification",
    description: "Persist versioned financing topic assessments and report manifests",
    relativePath: "sql/migrations/202608020002_financing_topic_classification.sql",
    checksum: "975dd40dfe6d96a26ff81e376525e4779bdc8ed885c14ccf3eb02bca296789ef"
  }),
  Object.freeze({
    id: "202608020003_industry_draft_consistency",
    description: "Normalize industry draft states and retain only the latest draft for identical prospectus PDFs",
    relativePath: "sql/migrations/202608020003_industry_draft_consistency.sql",
    checksum: "742d6af9d70ac247c300345a0419dc9decc78855e96f2d28ab02ed358f53afc8"
  }),
  Object.freeze({
    id: "202608040001_company_entry_revision",
    description: "Add optimistic revisions for field-owned company entry commands",
    relativePath: "sql/migrations/202608040001_company_entry_revision.sql",
    checksum: "00246e5114c3b5c4fe1cc6850d064ed09357e3be05170a14a5d81b242bfa9b4a"
  }),
  Object.freeze({
    id: "202608070001_token_usage_hourly",
    description: "Persist durable hourly token usage aggregates by business domain",
    relativePath: "sql/migrations/202608070001_token_usage_hourly.sql",
    checksum: "e1a7fb5cc7060a9c40a80292aad00ab440ec5e807fe47ff04cf707d3e7c223aa"
  }),
  Object.freeze({
    id: "202608120001_us_company_candidate_revision",
    description: "Add optimistic revisions for US radar candidate commands",
    relativePath: "sql/migrations/202608120001_us_company_candidate_revision.sql",
    checksum: "3ed81fc548a2c763ee724d272383356fbd024029e0d9162469d0bdda37733ddb"
  }),
  Object.freeze({
    id: "202608120002_pipeline_stage_checkpoints",
    description: "Persist versioned high-cost pipeline stage checkpoints",
    relativePath: "sql/migrations/202608120002_pipeline_stage_checkpoints.sql",
    checksum: "f5dd6709738b6be033042fa1e86fcce174a1212ce3e0104adfd91afbbbfab349"
  }),
  Object.freeze({
    id: "202608180001_pipeline_checkpoint_leases",
    description: "Fence high-cost pipeline checkpoint writers with renewable leases",
    relativePath: "sql/migrations/202608180001_pipeline_checkpoint_leases.sql",
    checksum: "b18e7ede1fc66149cdb8529c16faac404f59f8962ea7d5f5db536cdf693a1489"
  }),
  Object.freeze({
    id: "202609010001_company_directory_projection",
    description: "Materialize lightweight company directory fields for indexed pagination",
    relativePath: "sql/migrations/202609010001_company_directory_projection.sql",
    checksum: "553e6bbd2f126d9e9be5727b43622b1bab1034b05dd5d98205156248442ab701"
  }),
  Object.freeze({
    id: "202609070001_runtime_recovery_metrics",
    description: "Index durable drafts and persist crawler domain budgets and health",
    relativePath: "sql/migrations/202609070001_runtime_recovery_metrics.sql",
    checksum: "d82edff308d7cfbea7c46f01958f1896f678e57c06eef2e81fbcaf24346c5e18"
  }),
  Object.freeze({
    id: "202609160001_search_read_projection",
    description: "Maintain lightweight entry and overseas company search documents transactionally",
    relativePath: "sql/migrations/202609160001_search_read_projection.sql",
    checksum: "87be307ed0facebaa8435c62f612fc56b7e6e70ba93d16db4ee9801869228f76"
  }),
  Object.freeze({
    id: "202609200001_mcp_authorization",
    description: "Persist expiring MCP OAuth grants and hashed credentials",
    relativePath: "sql/migrations/202609200001_mcp_authorization.sql",
    checksum: "4ad5ac8bea5bdfd0e9fba3ec817481a8b4a667fdb9a502beea99a88a814e9891"
  }),
  Object.freeze({
    id: "202609280001_radar_recovery_indexes",
    description: "Index radar recovery queue, candidate task bindings and retention lookups",
    relativePath: "sql/migrations/202609280001_radar_recovery_indexes.sql",
    checksum: "ff412ea3fa350da886322bca662d10f18b288082bde60a151fa8ff6f58b8f8c3"
  }),
  Object.freeze({
    id: "202609290001_relation_projection_leases",
    description: "Fence relation projection workers with bounded renewable execution leases",
    relativePath: "sql/migrations/202609290001_relation_projection_leases.sql",
    checksum: "ad40d886e435ccc652db389e08cb21c9d9b154cc4bc74eda8bfc38edbbaf6e44"
  }),
  Object.freeze({
    id: "202609290002_entry_publication_receipts",
    description: "Retain immutable publication receipts across worker recovery and deletion",
    relativePath: "sql/migrations/202609290002_entry_publication_receipts.sql",
    checksum: "04d53e32f26d011d1ee05e6ce2f757a59b475066c232ad1dc678159fc6f65d8c"
  }),
  Object.freeze({
    id: "202609290003_vector_index_revisions",
    description: "Track transactional vector search revisions by company and source",
    relativePath: "sql/migrations/202609290003_vector_index_revisions.sql",
    checksum: "b4fc48ed8eeeb1ef23b9e24d5f23bcc549a379d0cb03eb537ae25738ff3591c2"
  }),
  Object.freeze({
    id: "202609290004_task_artifacts",
    description: "Store immutable task artifacts with retained original capacity limits",
    relativePath: "sql/migrations/202609290004_task_artifacts.sql",
    checksum: "bb5f28271740b56d9cc47dded5116bff6aaf5f4df304d4e89dfabd9fc9be8d62"
  }),
  Object.freeze({
    id: "202609290005_task_artifact_bindings",
    description: "Atomically bind stable requests to retained task artifacts",
    relativePath: "sql/migrations/202609290005_task_artifact_bindings.sql",
    checksum: "3d1a63a24cb98e8471f5d750e04c3157eae7ffa5d035e0593210ba3b36bcca9e"
  }),
  Object.freeze({
    id: "202609290006_task_artifact_binding_digest_index",
    description: "Bound task artifact metadata inspection by indexed digest lookup",
    relativePath: "sql/migrations/202609290006_task_artifact_binding_digest_index.sql",
    checksum: "9ec3d7cfc9223905c1e8ea36ac3983202c9756dc1707be590147ce523c01587e"
  }),
  Object.freeze({
    id: "202609300001_financing_notification_delivery_ownership",
    description: "Fence financing notification delivery and allow verified bounded retry",
    relativePath: "sql/migrations/202609300001_financing_notification_delivery_ownership.sql",
    checksum: "8c3f6f0a2bbd09eef444fbb15b1878d2362328ff1998b20d07878bc7ea219003"
  }),
  Object.freeze({
    id: "202609300002_entry_delete_identity_tombstones",
    description: "Prevent late automatic radar publication from recreating deleted company identities",
    relativePath: "sql/migrations/202609300002_entry_delete_identity_tombstones.sql",
    checksum: "d0b20d513e0679c1b3517f7f69704fd6fd9461f5792ad80d6e60466b053b5974"
  }),
  Object.freeze({
    id: "202610010001_late_execution_artifacts",
    description: "Retain immutable terminal claims and isolated late task artifacts",
    relativePath: "sql/migrations/202610010001_late_execution_artifacts.sql",
    checksum: "c8394c41e7769910c7dc55478b5dc9c302b318222da7f102c57dc71ce2280bfe"
  }),
  Object.freeze({
    id: "202610010002_candidate_work_execution_receipts",
    description: "Capture released, replaced, and expired radar candidate work claims",
    relativePath: "sql/migrations/202610010002_candidate_work_execution_receipts.sql",
    checksum: "ac96adc8fe2cbad540d4da0f6899b2667bb98a8f7a359df96a38c82781043b19"
  }),
  Object.freeze({
    id: "202610010003_scan_job_execution_receipts",
    description: "Capture terminal, replaced, and expired financing radar scan claims",
    relativePath: "sql/migrations/202610010003_scan_job_execution_receipts.sql",
    checksum: "e07e0722c137a58c2ff1bef45b18644239c2800a284e9f53e9411f91b0c642af"
  }),
  Object.freeze({
    id: "202610010004_published_job_execution_receipts",
    description: "Bind published-entry job execution receipts to immutable entry identities",
    relativePath: "sql/migrations/202610010004_published_job_execution_receipts.sql",
    checksum: "2ed717b0156caddf61af11b908fad60dfda6a66ac32b710417c7771e0e467f79"
  }),
  Object.freeze({
    id: "202610010005_relation_projection_execution_receipts",
    description: "Capture terminal, replaced, and expired AI relation projection claims",
    relativePath: "sql/migrations/202610010005_relation_projection_execution_receipts.sql",
    checksum: "d75b3752189c52b32323bfb964c2081b8d44ca9c1ef75c0945cd018bf1f60060"
  }),
  Object.freeze({
    id: "202610010006_relation_planner_execution_receipts",
    description: "Capture content connection planner execution claims for late result retention",
    relativePath: "sql/migrations/202610010006_relation_planner_execution_receipts.sql",
    checksum: "ecad0d7dd8fe68032dcc96e653ab9f308b8e5510f5f37841b78d293205e4a926"
  }),
  Object.freeze({
    id: "202610010007_late_task_artifact_retirement",
    description: "Retain late artifact identity after bounded payload retirement",
    relativePath: "sql/migrations/202610010007_late_task_artifact_retirement.sql",
    checksum: "237da35a7bd2975fde23114f3dca49c07846246c3f0f3603eb3eb8c44af6863a"
  }),
  Object.freeze({
    id: "202610010008_execution_receipt_budget_identity",
    description: "Snapshot unambiguous radar budget identities into future execution receipts",
    relativePath: "sql/migrations/202610010008_execution_receipt_budget_identity.sql",
    checksum: "b889e8be947da293cf41a1be7ac13271f2b59cd8db767901928abbf6a9f8ebac"
  }),
  Object.freeze({
    id: "202610050001_workflow_outbox_inbox",
    description: "Persist durable domain event delivery and idempotent consumer effects",
    relativePath: "sql/migrations/202610050001_workflow_outbox_inbox.sql",
    checksum: "becdfeccd18e06ef220aca4853a34f5fb19193051ac76512213d144a9fef24c7"
  }),
  Object.freeze({
    id: "202610050002_entry_quality_decisions",
    description: "Persist revision-bound Entry and Draft publication quality decisions",
    relativePath: "sql/migrations/202610050002_entry_quality_decisions.sql",
    checksum: "ee631c6cc1c928b5b5ede7c19eceb436249bb5b0a5a8ff96405f0eb5a41e07bf"
  }),
  Object.freeze({
    id: "202610050003_entity_identity",
    description: "Persist canonical entity identities, aliases and revision-bound resolution decisions",
    relativePath: "sql/migrations/202610050003_entity_identity.sql",
    checksum: "cf51fe9b61f4f48a93b359f541c6ffe550b32c97a52ea215ac44964cdb514e62"
  }),
  Object.freeze({
    id: "202610050004_entity_external_identifiers",
    description: "Persist strong external entity identifiers for evidence-based resolution",
    relativePath: "sql/migrations/202610050004_entity_external_identifiers.sql",
    checksum: "7135539e31ea5744728bc871753a221da9fb087faee009e249793e597ac9bc93"
  }),
  Object.freeze({
    id: "202610050005_entity_identity_redirects",
    description: "Keep stable active resource ownership and merge redirect history",
    relativePath: "sql/migrations/202610050005_entity_identity_redirects.sql",
    checksum: "05b2cc5faf869985afa5fb77a84f5b69d1dfbc378cd17c142eeea82b5b179916"
  }),
  Object.freeze({
    id: "202610050006_entity_relationships",
    description: "Persist authoritative versioned relationships between canonical identities",
    relativePath: "sql/migrations/202610050006_entity_relationships.sql",
    checksum: "670aad0ce1013c03cb0c91a8f2c8c005493bc57bceb8a9f50b7489380202444c"
  }),
  Object.freeze({
    id: "202610050007_financing_report_schedule_manifests",
    description: "Persist leased financing report schedule runs and retained checkpoints",
    relativePath: "sql/migrations/202610050007_financing_report_schedule_manifests.sql",
    checksum: "7b9b7076c712b87837a524e377a7eacb5e5e3538e7b66d95eccee6a0f7c992d2"
  }),
  Object.freeze({
    id: "202610050008_person_duplicate_review_work_items",
    description: "Persist person duplicate review runs and resolvable pair work items",
    relativePath: "sql/migrations/202610050008_person_duplicate_review_work_items.sql",
    checksum: "042723cfd22b364f864a088365017420e76a50ed0ba6269e628ddbc7bce3f83f"
  }),
  Object.freeze({
    id: "202610050009_legal_file_index_revision",
    description: "Fence resumable legal file indexes by content and embedding revision",
    relativePath: "sql/migrations/202610050009_legal_file_index_revision.sql",
    checksum: "5935ca75b6fde1ff9c893ce4af7fcb27c74691bfe11b06ce3e67e7ea83b44502"
  }),
  Object.freeze({
    id: "202610060001_corpus_frontier_cursors",
    description: "Move knowledge maintenance corpus frontier cursors out of generic app state",
    relativePath: "sql/migrations/202610060001_corpus_frontier_cursors.sql",
    checksum: "b2547fe91c7ba34fea2d2dfd9373e08b3cac1398d92b72922259f9c4c20a9533"
  }),
  Object.freeze({
    id: "202610060002_research_graph_knowledge_state",
    description: "Persist revision-fenced research graph knowledge outside generic app state",
    relativePath: "sql/migrations/202610060002_research_graph_knowledge_state.sql",
    checksum: "7db02af8cb96320941fc84b5e23cb89b833198a0bb15ea18218e2c1db0f934d4"
  }),
  Object.freeze({
    id: "202610060003_auth_state",
    description: "Persist revision-fenced users and sessions outside generic app state",
    relativePath: "sql/migrations/202610060003_auth_state.sql",
    checksum: "7c51ac947caa43951e36040d03c8fe0087b8ec1ef91f2778cb34bc87090564a2"
  }),
  Object.freeze({
    id: "202610060004_financing_radar_state",
    description: "Move CN financing radar metadata and legacy arrays out of generic app state",
    relativePath: "sql/migrations/202610060004_financing_radar_state.sql",
    checksum: "24a33b4ab4dbe56c7721b76e508d57c462670e5f36e8d656bb54ae798adb937b"
  }),
  Object.freeze({
    id: "202610060005_company_directory_taxonomy",
    description: "Move company directory taxonomy out of generic app state",
    relativePath: "sql/migrations/202610060005_company_directory_taxonomy.sql",
    checksum: "84c695ed8b7336bbd454d96ab9441ffde9ac238fbf73f86dc43f7262e4ce0531"
  }),
  Object.freeze({
    id: "202610060006_lint_state",
    description: "Move Lint configuration, health, and legacy arrays out of generic app state",
    relativePath: "sql/migrations/202610060006_lint_state.sql",
    checksum: "534944477c63e6afd019ca0e4537cfcdf74ca20710328c3486c1c5cafae80a4b"
  }),
  Object.freeze({
    id: "202610060007_person_duplicate_review_legacy_state",
    description: "Import legacy person duplicate review state into its dedicated owner",
    relativePath: "sql/migrations/202610060007_person_duplicate_review_legacy_state.sql",
    checksum: "074eabbfc2d16bbb730c1636db17a6256d5d55dd52b4b61e937cb2911e778520"
  }),
  Object.freeze({
    id: "202610060008_us_company_radar_legacy_state",
    description: "Import legacy overseas radar state into its dedicated owner",
    relativePath: "sql/migrations/202610060008_us_company_radar_legacy_state.sql",
    checksum: "e4504cf768994b1e5406d5d54fd6476cd40a391f03f7717208595541abe519bd"
  }),
  Object.freeze({ id: "202610070001_us_company_directory_projection", description: "Materialize the overseas company directory for indexed server-side pagination", relativePath: "sql/migrations/202610070001_us_company_directory_projection.sql", checksum: "179ebfdc6fbd6487bf646993bd69182369a7e80b204ee0d5fdcb6628cbea156a" }),
  Object.freeze({
    id: "202611180001_radar_maintenance_lookup_indexes",
    description: "Index radar entry bindings and lint keyset pages to bound maintenance lookup cost",
    relativePath: "sql/migrations/202611180001_radar_maintenance_lookup_indexes.sql",
    checksum: "ce292529596f3d171f254a33ec0758dec281eebdb543c9e053d554ac87d7ef3b"
  }),
  Object.freeze({
    id: "202612240001_radar_draft_budget_lookup",
    description: "Index radar draft bindings for material vector budget ownership",
    relativePath: "sql/migrations/202612240001_radar_draft_budget_lookup.sql",
    checksum: "220e79b2260455df4c7dee76ffeefca5d5ff009ff6cde7471febd3ffda2d3095"
  }),
  Object.freeze({
    id: "202612240002_us_radar_activity",
    description: "Index active overseas company ingest jobs for directory polling",
    relativePath: "sql/migrations/202612240002_us_radar_activity.sql",
    checksum: "f7d5774a5faf059b83f8edb8e9cdf5e73c5a6312f6b35e3e9e644672e5a56ac8"
  }),
  Object.freeze({
    id: "202612250002_reader_lookup",
    description: "Index exact search titles and non-archived workspace drafts",
    relativePath: "sql/migrations/202612250002_reader_lookup.sql",
    checksum: "24c77aace1b072e7bb2f10155a3102ed46481d2e1e69ccf2c334c2e3cb1f83ba"
  })
]);

module.exports = { MIGRATION_SOURCES };
