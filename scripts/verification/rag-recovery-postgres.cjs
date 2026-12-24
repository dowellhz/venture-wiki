"use strict";
const { verifyPublicationFailures } = require("./publication-failure-checks.cjs");
const { verifyCeoRecoveryBudget } = require("./ceo-recovery-budget-checks.cjs");
const { verifyCeoRecoveryCommit } = require("./ceo-recovery-commit-checks.cjs");
const { verifyCeoRecoveryProcess } = require("./ceo-recovery-process.cjs");
const { verifyPersonDuplicateJudgeProcess } = require("./person-duplicate-judge-recovery-process.cjs");
const { verifyResearchPlanningRecoveryProcess } = require("./research-planning-recovery-process.cjs");
const { verifyUsCompanyRadarRecoveryProcess } = require("./us-company-radar-recovery-process.cjs");
const { verifyIndustrySectionRepair } = require("./industry-section-repair.cjs");
const { verifyManualEvidenceEvaluationRetry } = require("./manual-evidence-evaluation-retry.cjs");
const { verifyManualEvidenceSourceGap } = require("./manual-evidence-source-gap-process.cjs");
const {
  verifyManualEvidenceSourceRetryRetention
} = require("./manual-evidence-source-retry-retention-checks.cjs");
const { verifyManualEvidenceProcess } = require("./manual-evidence-recovery-process.cjs");
const { verifyManualEvidenceLostSource } = require("./manual-evidence-lost-source.cjs");
const { verifyManualEvidenceFetch } = require("./manual-evidence-fetch-checks.cjs");
const { verifyManualEvidenceRuntime } = require("./manual-evidence-runtime-checks.cjs");
const { verifyIndexRecovery } = require("./index-recovery-process.cjs");
const assert = require("node:assert/strict");
const { createPostgresIndexModelBudgetStore } = require("../../storage/postgres/indexing/postgres-index-model-budget-store.js");
const { initializeStandaloneIndexBudget } = require("../../ingest/material/index-model-budget-identity.js");
const { createIndexModelBudgetContextService } = require("../../ingest/material/index-model-budget-context-service.js");
const { createModelCallBudgetService } = require("../../ai/model-call-budget-service.js");
const { RADAR_MODEL_BUDGET_NAMESPACE } = require("../../shared/pipeline-checkpoint-contract.js");
const { lockIndexBudgetTarget } = require("../../storage/postgres/indexing/postgres-index-budget-execution-guard.js");
const { withTransaction } = require("../../shared/unit-of-work.js");
const { createEmbeddingProvider } = require("../../rag/embedding-rag/embedding-provider.js");
const { embeddingIdentityKey } = require("../../rag/embedding-identity.js");
const { createPostgresVectorStore, readDiverseFallbackCandidates } = require("../../storage/postgres/postgres-vector-store.js");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { Pool } = require("pg");
const { verifyNameCorrectionArtifacts } = require("./name-correction-artifact-checks.cjs");
const { verifyDiscoveryModelArtifacts } = require("./discovery-model-artifact-checks.cjs");
const { verifyTaskArtifactRetention } = require("./task-artifact-retention-checks.cjs");
const { verifyContentObjectRetention } = require("./content-object-retention-checks.cjs");
const {
  verifyMaterialArchiveIntegrityUpgrade
} = require("./material-archive-integrity-upgrade-checks.cjs");
const { verifyWikiJobCleanupConcurrency } = require("./wiki-job-cleanup-concurrency-checks.cjs");
const { verifyLintResearchCommit } = require("./lint-research-commit-checks.cjs");
const { verifyEntryRegenerationCommit } = require("./entry-regeneration-commit-checks.cjs");
const { verifyPersonEnrichmentCommit } = require("./person-enrichment-commit-checks.cjs");
const { verifyPersonMaintenanceCommit } = require("./person-maintenance-commit-checks.cjs");
const { verifyLegacyJobMigration } = require("./legacy-job-migration-checks.cjs");
const { verifyTaskArtifacts } = require("./task-artifact-checks.cjs");
const { verifyLateExecutionArtifacts } = require("./late-execution-artifact-checks.cjs");
const { verifyRagRecovery, parseTarget, fixtureVector } = require("./rag-recovery-process.cjs");
const { writeStdout, writeStderr } = require("../../shared/cli-output.js");

async function verify(host, port) {
  const schema = `rag_recovery_check_${Date.now()}`;
  const { target } = parseTarget([host, port, schema, ""]);
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public -c statement_timeout=10000` });
  const query = pool.query.bind(pool);
  try {
    await query(`CREATE SCHEMA ${schema}`);
    for (const file of ["sql/postgres-wiki-core.sql", "sql/postgres-us-company.sql",
      "sql/migrations/202607190005_us_company_discovery_events.sql",
      "sql/migrations/202607190006_us_company_entity_candidates.sql",
      "sql/migrations/202608120001_us_company_candidate_revision.sql",
      "sql/migrations/202607230001_wiki_job_leases.sql",
      "sql/migrations/202608040001_company_entry_revision.sql",
      "sql/migrations/202608010001_financing_radar_candidate_work_items.sql",
      "sql/migrations/202608120002_pipeline_stage_checkpoints.sql", "sql/migrations/202608180001_pipeline_checkpoint_leases.sql", "sql/migrations/202609290001_relation_projection_leases.sql", "sql/migrations/202609290004_task_artifacts.sql", "sql/migrations/202609290005_task_artifact_bindings.sql", "sql/migrations/202609290006_task_artifact_binding_digest_index.sql", "sql/migrations/202610010001_late_execution_artifacts.sql", "sql/migrations/202610010002_candidate_work_execution_receipts.sql", "sql/migrations/202610010003_scan_job_execution_receipts.sql", "sql/migrations/202610010004_published_job_execution_receipts.sql", "sql/migrations/202610010005_relation_projection_execution_receipts.sql", "sql/migrations/202610010006_relation_planner_execution_receipts.sql", "sql/migrations/202610010007_late_task_artifact_retirement.sql", "sql/migrations/202610010008_execution_receipt_budget_identity.sql"]) {
      await query(await readFile(path.resolve(__dirname, "../..", file), "utf8"));
    }
    // Actual JSON-vector fallback SQL, without requiring the optional pgvector extension.
    await query(`CREATE TABLE wiki_chunks(id text PRIMARY KEY, document_id text, source_id text,
      company_name text, chunk_index integer, trust_priority text, content text, metadata jsonb,
      embedding_dim integer, embedding_json jsonb, created_at timestamptz DEFAULT now())`);
    await query(await readFile(path.resolve(__dirname, "../../sql/migrations/202609290003_vector_index_revisions.sql"), "utf8"));
    await query(`INSERT INTO wiki_chunks VALUES
      ('a','doc-a','source-a','A',0,'public','persisted vector evidence A','{}',20000,$1::jsonb,now()),
      ('b','doc-b','source-b','B',0,'public','persisted vector evidence B','{}',20000,$2::jsonb,now())`,
    [JSON.stringify(fixtureVector()), JSON.stringify(fixtureVector().map((value, index) => index % 2 ? -value : value))]);
    await query("ALTER TABLE wiki_chunks ADD COLUMN embedding_model text");
    const provider = createEmbeddingProvider({ readLocalEmbeddingConfig: () => ({ enabled: false }),
      readEmbeddingConfig: () => ({ enabled: true, provider: "fixture", endpoint: "https://fixture.invalid", model: "fixture" }) });
    const model = embeddingIdentityKey(await provider.resolveEmbeddingIdentity());
    await query("UPDATE wiki_chunks SET embedding_model=$1", [model]);
    await query(`INSERT INTO wiki_chunks SELECT 'old-model', document_id, source_id, company_name,
      chunk_index, trust_priority, content, metadata, embedding_dim, embedding_json, created_at, 'old-model'
      FROM wiki_chunks WHERE id='a'`);
    const hits = await readDiverseFallbackCandidates(pool, { embeddingDim: 20000, embeddingModel: model });
    assert.deepEqual(hits.rows.map(row => row.id).sort(), ["a", "b"]);
    const missing = await readDiverseFallbackCandidates(pool, { embeddingDim: 20000, embeddingModel: "unknown-model" });
    assert.equal(missing.rows.length, 0);
    await verifyPublicationFailures({ pool, query });
    writeStdout("Publication failures: durable blocked effects and subscribers survive lease replacement; stale checkpoint writes rejected\n");
    await verifyCeoRecoveryBudget({ pool, query });
    writeStdout("CEO recovery and person enrichment budget: original ledger reused; stale leases, forged company and changed entry rejected\n");
    await verifyCeoRecoveryCommit({ pool, query });
    writeStdout("CEO recovery commit: company/person snapshot fenced; durable receipt survives lease replacement\n");
    await verifyCeoRecoveryProcess({ query, target: { host, port, database: "postgres" }, schema });
    writeStdout("CEO recovery process: SIGKILL after model checkpoint; cold worker restart reuses result and commits once\n");
    await verifyPersonDuplicateJudgeProcess({ query, target: { host, port, database: "postgres" }, schema });
    writeStdout("Person duplicate judge: SIGKILL after result checkpoint; cold process reuses one paid response\n");
    await verifyResearchPlanningRecoveryProcess({ query, target: { host, port, database: "postgres" }, schema });
    writeStdout("Company research plan: SIGKILL after material model checkpoint; cold process makes zero model requests and stale owner cannot write\n");
    await verifyUsCompanyRadarRecoveryProcess({ query, target: { host, port, database: "postgres" }, schema });
    writeStdout("US radar candidate and event: SIGKILL after durable search/model checkpoints; cold processes reuse paid work and fenced owners commit once\n");
    await verifyIndustrySectionRepair({ pool, query });
    writeStdout("Industry section repair: real immutable files, legacy source adoption, retry after interruption, eight concurrent repairs, entry/source conflict and deletion preserved\n");
    await verifyTaskArtifacts({ pool, query });
    await verifyLateExecutionArtifacts({ pool, query });
    writeStdout("Late model artifacts: terminal jobs plus candidate, scan, published-entry, relation-extraction, and content-connection claims retain immutable readable results without reclaiming execution ownership\n");
    await verifyTaskArtifactRetention({ pool, query });
    writeStdout("Artifact and execution receipt retention: retired payloads keep immutable metadata; only old unreferenced receipts backed by irreversible budget tombstones are deleted\n");
    await verifyContentObjectRetention({ pool, query });
    writeStdout("Content object retention: all current-schema and fallback references preserved; quarantine remains readable; old orphan purged\n");
    await verifyMaterialArchiveIntegrityUpgrade({ pool, query });
    writeStdout("Material archive integrity upgrade: self-sealed legacy bytes survive the pre-receipt crash window and bind once\n");
    await verifyLintResearchCommit({ pool, query });
    writeStdout("Lint research commit: one finding conditionally updated; stale and deleted snapshots preserve the produced draft without recreating state\n");
    await verifyEntryRegenerationCommit({ pool, query });
    writeStdout("Entry regeneration commit: stale entry revision rejected; visible draft and new source retained without overwriting current entry/source\n");
    await verifyPersonEnrichmentCommit({ pool, query });
    writeStdout("Person enrichment commit: person and company links commit atomically; concurrent company revision rolls back the full mutation\n");
    await verifyPersonMaintenanceCommit({ pool, query });
    writeStdout("Person maintenance commit: assembled store creates and updates people with entry/job fences; stale batches roll back\n");
    await verifyLegacyJobMigration({ pool, query });
    writeStdout("Legacy job migration: concurrent authoritative rows remain immutable while stale app-state copies retire\n");
    await verifyDiscoveryModelArtifacts({ pool, query });
    await verifyDiscoveryModelArtifacts({ pool, query, workerInjection: true });
    writeStdout("Semantic worker injection: replacement lease reuses paid result; stale owner rejected; original ledger unchanged\n");
    await verifyNameCorrectionArtifacts({ pool, query });
    await verifyManualEvidenceRuntime({ pool, query });
    await verifyManualEvidenceEvaluationRetry({ pool, query });
    await verifyManualEvidenceEvaluationRetry({ pool, query, maxCalls: 1 });
    writeStdout("Manual evidence evaluation: 503 retains source and waiting receipt; consumer retries once within original two-call ledger\n");
    await verifyManualEvidenceFetch({ pool, query });
    await verifyManualEvidenceFetch({ pool, query, late: true });
    await verifyManualEvidenceLostSource({ pool, query });
    await verifyManualEvidenceLostSource({ pool, query, deleted: true });
    writeStdout("Manual evidence lost owner: HTTP disconnect retains readable source; replacement candidate and original ledger unchanged; stale review rejected\n");
    await verifyManualEvidenceProcess({ pool, query, target, schema });
    await verifyManualEvidenceSourceGap({ pool, query, target, schema });
    await verifyManualEvidenceSourceRetryRetention({ pool, query });
    writeStdout("Source retry retention: completed ledgers compact to quota tombstones; blocked rows remain; cursor failure rolls back\n");
    writeStdout("Source publication recovery: two SIGKILL barriers, conditional stage restoration, zero refetches, one evaluation on original ledger\n");
    writeStdout("Manual evidence process: two SIGKILL barriers, three processes, one paid result, original fetch and model ledgers retained\n");
    writeStdout("Manual evidence fetch: confirmed first URL survives interruption; only second URL repeats; one model call under original budget\n");
    writeStdout("Manual evidence: prepared source persists before model, failed final commit resumes one paid result, stale/published work rejected\n");
    await verifyRagRecovery({ query, target, schema });
    await verifyIndexOwnership(pool, query);
    await verifyVectorTransaction(pool, query);
    await verifyIndexRecovery({ query, target, schema });
    await verifyWikiJobCleanupConcurrency({ pool, query });
    writeStdout("Job lifecycle maintenance: terminal result trim and deletion reject concurrent requeue; finalization rejects wrong type and nonterminal outcomes\n");
    writeStdout("Index recovery: three SIGKILL barriers, four workers, one distillation, one embedding and one vector write\n");
    writeStdout("RAG recovery: large vector artifact reference, four SIGKILL barriers, five workers, original two-call ledger unchanged on replay\n");
  } finally {
    await query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await pool.end();
  }
}
if (require.main === module) verify(...process.argv.slice(2)).catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
module.exports = { verify };

async function verifyIndexOwnership(pool, query) {
  await query("INSERT INTO wiki_sources_core(id,data) VALUES('index-source',$1::jsonb)", [JSON.stringify({ id: "index-source" })]);
  await query("INSERT INTO wiki_entries(id,data) VALUES('index-entry',$1::jsonb)",
    [JSON.stringify({ id: "index-entry", status: "已发布", sourceIds: ["index-source"] })]);
  await query("INSERT INTO wiki_drafts(id,data) VALUES('index-draft',$1::jsonb)",
    [JSON.stringify({ id: "index-draft", sourceIds: ["index-source"] })]);
  await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data) VALUES('index-candidate',$1::jsonb)",
    [JSON.stringify({ autoIngestEntryId: "index-entry", autoIngestDraftId: "index-draft", autoIngestTaskId: "original-index-task" })]);
  for (const [id, type, payload] of [
    ["index-material", "material-vector-index", { sourceId: "index-source" }],
    ["index-entry-job", "entry-search-index", { entryId: "index-entry" }]
  ]) {
    await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,lease_id,lease_expires_at)
      VALUES($1,$2,'running',$3::jsonb,'index-lease',clock_timestamp()+interval '1 minute')`, [id, type, JSON.stringify(payload)]);
    const client = await pool.connect();
    try {
      const result = await withTransaction(client, tx => lockIndexBudgetTarget(tx, { jobId: id, leaseId: "index-lease" }));
      assert.equal(result.ok, true, result.error);
      assert.equal(result.candidate.data.autoIngestTaskId, "original-index-task");
    } finally { client.release(); }
  }
  const ledger = { version: 1, taskId: "original-index-task", startedAt: Date.now(), calls: [],
    limits: { maxCalls: 1, maxTokens: 100, maxDurationMs: 60000 }, requestOutputTokenLimit: 50 };
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints
    (task_id,namespace,owner_type,owner_id,status,design_version,data,revision)
    VALUES($1,$2,'radar_candidate','index-candidate','running','1',$3::jsonb,1)`,
  [`${RADAR_MODEL_BUDGET_NAMESPACE}:original-index-task`, RADAR_MODEL_BUDGET_NAMESPACE, JSON.stringify(ledger)]);
  const repository = createPostgresIndexModelBudgetStore({ withClient: async fn => {
    const client = await pool.connect(); try { return await fn(client); } finally { client.release(); }
  } });
  const prepare = () => createIndexModelBudgetContextService({ repository, createBudgetService: createModelCallBudgetService })
    .prepare({ id: "index-material", type: "material-vector-index" }, { executionLease: { leaseId: "index-lease" } });
  const first = await prepare();
  assert.equal(first.ok, true, first.error);
  const reservation = await first.context.modelCallBudget.reserve({ operation: "embedding", model: "fixture", requestRevision: "v1", maxTokens: 10 });
  assert.equal(reservation.ok, true, reservation.error);
  const second = await prepare();
  assert.equal(second.ok, true, second.error);
  assert.equal((await second.context.modelCallBudget.reserve({ operation: "embedding", model: "fixture", requestRevision: "v2", maxTokens: 10 })).code, "MODEL_BUDGET_EXHAUSTED");
  const artifact = await second.context.modelArtifactStore.write({ vectors: [[1, 0]] });
  assert.equal(artifact.ok, true, artifact.error);
  const opened = await repository.openIndexModelBudget({ jobId: "index-material", leaseId: "index-lease" });
  assert.equal(opened.ok, true, opened.error);
  const reset = structuredClone(opened.checkpoint); reset.calls = [];
  assert.equal((await repository.writeIndexModelBudget(opened.identity, reset, { expectedRevision: opened.revision })).code, "MODEL_BUDGET_WRITE_INVALID");
  const competing = await Promise.all([1, 2].map(() => repository.writeIndexModelBudget(
    opened.identity, opened.checkpoint, { expectedRevision: opened.revision })));
  assert.equal(competing.filter(result => result.ok).length, 1);
  const beforeLeaseChange = await repository.openIndexModelBudget({ jobId: "index-material", leaseId: "index-lease" });
  await query("UPDATE wiki_jobs SET lease_id='replacement-lease' WHERE id='index-material'");
  assert.equal((await repository.writeIndexModelBudget(opened.identity, beforeLeaseChange.checkpoint,
    { expectedRevision: beforeLeaseChange.revision })).ok, false);
  const replacement = await repository.openIndexModelBudget({ jobId: "index-material", leaseId: "replacement-lease" });
  assert.equal(replacement.ok, true, replacement.error);
  assert.equal(replacement.revision, beforeLeaseChange.revision);
  assert.equal(replacement.checkpoint.calls.length, 1);
  await query("UPDATE wiki_jobs SET lease_id='index-lease' WHERE id='index-material'");
  await query("INSERT INTO wiki_sources_core(id,data) VALUES('ordinary-source',$1::jsonb)", [JSON.stringify({ id: "ordinary-source" })]);
  for (const id of ["ordinary-index", "ordinary-replacement"]) {
    await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,lease_id,lease_expires_at)
      VALUES($1,'material-vector-index','running','{"sourceId":"ordinary-source"}','ordinary-lease',clock_timestamp()+interval '1 minute')`, [id]);
  }
  let initialized = 0;
  const ordinaryRepository = createPostgresIndexModelBudgetStore({ withClient: async fn => {
    const client = await pool.connect(); try { return await fn(client); } finally { client.release(); }
  }, initializeStandaloneBudget: options => { initialized++;
    return initializeStandaloneIndexBudget({ ...options, nowMs: Date.now(),
      policy: { maxCalls: 1, maxTokens: 100, maxDurationMs: 60000, outputTokenLimit: 50 } });
  } });
  const prepareOrdinary = id => createIndexModelBudgetContextService({ repository: ordinaryRepository, createBudgetService: createModelCallBudgetService })
    .prepare({ id, type: "material-vector-index" }, { executionLease: { leaseId: "ordinary-lease" } });
  const ordinary = await prepareOrdinary("ordinary-index");
  assert.equal(ordinary.ok, true, ordinary.error);
  assert.equal((await ordinary.context.modelCallBudget.reserve({ operation: "embedding", model: "fixture", requestRevision: "v1", maxTokens: 10 })).ok, true);
  const resumed = await prepareOrdinary("ordinary-replacement");
  assert.equal(resumed.ok, true, resumed.error);
  assert.equal(resumed.context.radarBusinessTaskId, ordinary.context.radarBusinessTaskId);
  assert.equal((await resumed.context.modelCallBudget.reserve({ operation: "embedding", model: "fixture", requestRevision: "v2", maxTokens: 10 })).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal(initialized, 1);
  assert.equal(resumed.context.modelCallBudget.snapshot().migrationReserve.usageUnknown, true);
  await query("INSERT INTO wiki_entries(id,data) VALUES('ordinary-linked-entry',$1::jsonb)",
    [JSON.stringify({ id: "ordinary-linked-entry", status: "已发布", sourceIds: ["ordinary-source"] })]);
  await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data) VALUES('ordinary-now-radar',$1::jsonb)",
    [JSON.stringify({ autoIngestEntryId: "ordinary-linked-entry", autoIngestTaskId: "original-index-task" })]);
  const switched = await prepareOrdinary("ordinary-replacement");
  assert.equal(switched.ok, false);
  assert.equal(switched.code, "INDEX_MODEL_BUDGET_OWNER_CHANGED");
  assert.equal(initialized, 1);
  const frozenLedger = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1",
    [`index-model-budget-v1:${ordinary.context.radarBusinessTaskId}`])).rows[0].data;
  assert.equal(frozenLedger.calls.length, 1);
  assert.equal(frozenLedger.migrationReserve.usageUnknown, true);
  writeStdout("Index owner binding: later radar association cannot switch original standalone budget\n");
  writeStdout("Standalone index: replacement job retained original task, unknown history, and exhausted one-time grant\n");
  writeStdout("Index ledger: reset rejected, one concurrent revision winner, replaced lease cannot write; original usage retained\n");
  await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data) VALUES('index-other',$1::jsonb)",
    [JSON.stringify({ autoIngestDraftId: "index-draft", autoIngestTaskId: "other-task" })]);
  const client = await pool.connect();
  try {
    const result = await withTransaction(client, tx => lockIndexBudgetTarget(tx, { jobId: "index-material", leaseId: "index-lease" }));
    assert.equal(result.ok, false);
    assert.equal(result.code, "INDEX_MODEL_BUDGET_IDENTITY_REQUIRED");
  } finally { client.release(); }
  writeStdout("Index ownership: persisted entry/source targets resolve original task; multiple candidate owners rejected\n");
}

async function verifyVectorTransaction(pool, query) {
  await query(`CREATE TABLE wiki_documents(id text PRIMARY KEY,source_id text,company_name text,title text,
    source_type text,trust_priority text,uri text,archive_path text,markdown_path text,content_hash text,
    created_at timestamptz DEFAULT now(),metadata jsonb)`);
  await query(`ALTER TABLE wiki_chunks ADD COLUMN content_hash text, ADD COLUMN token_estimate integer,
    ADD COLUMN embedding text, ADD CONSTRAINT fixture_reject_chunk CHECK(content <> 'reject')`);
  const vectors = createPostgresVectorStore({ databaseUrl: "disposable", createPool: () => ({
    connect: pool.connect.bind(pool), query: async (sql, values) => {
      assert(!/^(BEGIN|COMMIT|ROLLBACK|INSERT|UPDATE|DELETE)/.test(sql.trim()), "transaction statements must use acquired client");
      return query(sql, values);
    }
  }), createSchemaReadinessService: () => ({ check: async () => ({ ok: true }) }) });
  const document = { id: "transaction-doc", sourceId: "transaction-source", contentHash: "hash", metadata: {} };
  const chunk = (id, content, index) => ({ id, content, index, contentHash: id, embedding: [1, 0], embeddingDim: 2,
    embeddingModel: "fixture:model:2", metadata: {} });
  const failed = await vectors.reconcileDocument({ document, chunks: [chunk("first", "valid", 0), chunk("second", "reject", 1)] });
  assert.equal(failed.ok, false);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_documents WHERE id=$1", [document.id])).rows[0].count, 0);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_chunks WHERE document_id=$1", [document.id])).rows[0].count, 0);
  const saved = await vectors.reconcileDocument({ document, chunks: [chunk("first", "valid", 0)] });
  assert.equal(saved.ok, true, saved.error);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_chunks WHERE document_id=$1", [document.id])).rows[0].count, 1);
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,lease_id,lease_expires_at)
    VALUES('vector-fence','material-vector-index','running','{}','lease',clock_timestamp()+interval '1 minute')`);
  const executionLease = { jobId: "vector-fence", leaseId: "lease" };
  for (const operation of ["write", "cleanup"]) {
    let injected = false;
    const fenced = createPostgresVectorStore({ databaseUrl: "disposable", createPool: () => ({
      query, connect: async () => {
        const client = await pool.connect();
        return { release: () => client.release(), query: async (sql, params) => {
          const result = await client.query(sql, params);
          const boundary = operation === "write" ? "INSERT INTO wiki_documents" : "DELETE FROM wiki_documents";
          if (!injected && sql.trim().startsWith(boundary)) {
            injected = true;
            await client.query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [executionLease.jobId]);
          }
          return result;
        } };
      }
    }), createSchemaReadinessService: () => ({ check: async () => ({ ok: true }) }) });
    const rejected = operation === "write"
      ? await fenced.reconcileDocument({ document: { ...document, contentHash: "stale" }, chunks: [], executionLease })
      : await fenced.deleteUnlistedDocumentsBySourceId(document.sourceId, [], { executionLease });
    assert.equal(injected, true);
    assert.equal(rejected.code, "JOB_EXECUTION_LEASE_LOST");
    assert.equal((await query("SELECT content_hash FROM wiki_documents WHERE id=$1", [document.id])).rows[0].content_hash, "hash");
    assert.equal((await query("SELECT count(*)::int AS count FROM wiki_chunks WHERE document_id=$1", [document.id])).rows[0].count, 1);
  }
  writeStdout("Vector lease fence: injected expiry after SQL mutation rolls back writes and cleanup, preserving previous document/chunk\n");
  writeStdout("Vector transaction: pinned client; later chunk failure rolled back document and earlier chunk; subsequent write succeeded\n");
}
