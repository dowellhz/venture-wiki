"use strict";
const assert = require("node:assert/strict");
const { createContentRelationService } = require("../../content-relation/content-relation-service.js");
const { createPostgresContentRelationRepository } = require("../../storage/postgres/content-relation/postgres-content-relation-repository.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createServerRadarModelBudgetRuntime } = require("../../server/server-radar-model-budget-runtime.js");
const { createRelationModelCheckpointRepository } = require("../../storage/postgres/content-relation/postgres-relation-model-checkpoint-repository.js");

async function verifyRelationModelBudget({ query, withClient }) {
  await verifyCanaryAdmission({ query, withClient });
  await verifyPlannerBudget({ query, withClient });
  const id = "relation-budget-entry", businessId = "relation-original-budget";
  const entry = { id, title: "关系预算公司", type: "公司", status: "已发布", qualityProfile: "financing_radar",
    updatedAt: "2026-09-29T00:00:00.000Z", sourceIds: [], sections: { 产品: "公司提供 Alpha 产品。" } };
  await query(`INSERT INTO wiki_entries (id,entry_type,status,content_hash,updated_at,data)
    VALUES ($1,'公司','已发布','relation-input-1',$2,$3::jsonb)`, [id, entry.updatedAt, JSON.stringify(entry)]);
  await query(`INSERT INTO wiki_financing_radar_candidates(candidate_key,data,workflow_outcome)
    VALUES ($1,$2::jsonb,'published')`, [id, JSON.stringify({ autoIngestEntryId: id, autoIngestTaskId: businessId })]);
  const ledgerKey = `radar-model-budget-v1:${businessId}`;
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,design_version,revision,data)
    VALUES ($1,'radar-model-budget-v1','radar_candidate',$2,'running','1',1,$3::jsonb)`,
  [ledgerKey, id, JSON.stringify({ version: 1, taskId: businessId, limits: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 600000 },
    startedAt: Date.now(), calls: [], requestOutputTokenLimit: 512 })]);
  const readLedger = async () => (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [ledgerKey])).rows[0].data;
  const store = { query, withClient, isEnabled: () => true,
    ...createPostgresRadarModelBudgetStore({ withClient }),
    readEntryById: async entryId => (await query("SELECT data FROM wiki_entries WHERE id=$1", [entryId])).rows?.[0]?.data,
    readEntriesByNames: async names => (await query("SELECT data FROM wiki_entries WHERE title=ANY($1::text[])", [names])).rows.map(row => row.data)
  };
  const repository = createPostgresContentRelationRepository({ postgresWikiStore: store });
  const budget = createServerRadarModelBudgetRuntime(store);
  let modelCalls = 0, failWrite = true;
  const service = () => createContentRelationService({ postgresWikiStore: store,
    repository: { ...repository, saveCandidates: async (...args) => failWrite
      ? { ok: false, error: "injected candidate storage failure" } : repository.saveCandidates(...args) },
    prepareRadarRelationBudget: budget.prepareRelation,
    config: { workerEnabled: true, aiExtractionEnabled: true },
    getModelConfig: () => ({ baseUrl: "https://model.invalid", model: "fixture", apiKey: "fixture" }),
    appendAuditEvent: async () => {},
    fetchImpl: async (_url, options) => {
      modelCalls++;
      assert.equal(JSON.parse(options.body).max_tokens, 512);
      assert.equal((await readLedger()).calls.length, 1, "reservation must exist before transport");
      return { ok: true, json: async () => ({ usage: { total_tokens: 100 }, choices: [{ message: { content: JSON.stringify({ relations: [{
        predicate: "company_offers_product", objectLabel: "Alpha", section: "产品", quote: entry.sections.产品,
        confidence: 0.99, reason: "原文" }] }) } }] }) };
    }
  });
  const queued = await service().extractEntry(id);
  assert.equal(queued.queued, true);
  const taskId = queued.taskId;
  const readTask = async () => (await query("SELECT * FROM content_relation_projection_tasks WHERE id=$1", [taskId])).rows[0];
  assert.equal((await service().runWorkerOnce({ limit: 1 })).failed, 1);
  const failed = await readTask();
  assert.equal(failed.data.modelCheckpointRevision, 1);
  assert.equal((await readLedger()).calls[0].status, "succeeded");
  assert.equal(modelCalls, 1);
  const checkpoint = structuredClone(failed.data.modelCheckpoints);
  const listed = (await repository.readRecentProjectionTasks({ limit: 200 })).find(row => row.id === taskId);
  assert.equal(listed.data.modelCheckpointRevision, 1);
  assert.equal(listed.data.modelCheckpoints, undefined, "task status queries must not serialize model artifacts");
  failWrite = false;
  await query("UPDATE content_relation_projection_tasks SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1", [taskId]);
  assert.equal((await service().runWorkerOnce({ limit: 1 })).completed, 1);
  assert.equal(modelCalls, 1, "fresh composition reuses the durable model response after candidate save failure");
  assert.equal((await readLedger()).calls.length, 1);
  assert.deepEqual((await readTask()).data.modelCheckpoints, checkpoint);
  assert.equal((await query("SELECT count(*)::int AS n FROM content_relation_candidates WHERE owner_id=$1", [id])).rows[0].n, 1);
  assert.deepEqual((await query("SELECT data FROM wiki_entries WHERE id=$1", [id])).rows[0].data, entry);

  await query("UPDATE wiki_entries SET content_hash='relation-input-2',data=jsonb_set(data,'{title}','\"新标题\"') WHERE id=$1", [id]);
  assert.equal((await service().extractEntry(id)).queued, true);
  assert.equal((await service().runWorkerOnce({ limit: 1 })).failed, 1);
  assert.equal(modelCalls, 1, "changed input cannot get a new candidate budget via a new projection attempt");
  assert.equal((await readLedger()).calls.length, 1);
  assert.deepEqual((await readTask()).data.modelCheckpoints, checkpoint, "budget exhaustion preserves the previous artifact");
  await query("UPDATE content_relation_projection_tasks SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1", [taskId]);
  const task = (await repository.claimProjectionTasks({ limit: 50 })).find(value => value.id === taskId);
  const execution = { taskId, executionId: task.data.executionId };
  const identity = { kind: "relation-projection", jobId: taskId, leaseId: execution.executionId, entryId: id,
    candidateKey: id, taskId: businessId };
  assert.equal((await store.readRadarModelBudget({ ...identity, taskId: "forged" })).ok, false);
  const changedCheckpoint = structuredClone(checkpoint);
  changedCheckpoint.relationExtractionModel.designVersion = "fixture-new-version";
  const faultStore = { withClient: fn => withClient(client => fn({ query: async (sql, params) => {
    const result = await client.query(sql, params);
    if (sql.includes("SET data=data || jsonb_build_object('modelCheckpoints'")) {
      await client.query("UPDATE content_relation_projection_tasks SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [taskId]);
    }
    return result;
  } })) };
  const checkpoints = createRelationModelCheckpointRepository({ postgresWikiStore: faultStore });
  assert.equal((await checkpoints.writeProjectionModelCheckpoint(task, execution, changedCheckpoint, { expectedRevision: 1 })).ok, false);
  assert.deepEqual((await readTask()).data.modelCheckpoints, checkpoint, "post-write lease loss rolls back the checkpoint");

  await query("UPDATE content_relation_projection_tasks SET data=data-'modelBudgetVersion' WHERE id=$1", [taskId]);
  assert.equal((await store.readRadarModelBudget(identity)).code, "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED");
  await query("UPDATE content_relation_projection_tasks SET data=data || '{\"modelBudgetVersion\":1}'::jsonb WHERE id=$1", [taskId]);
  await query(`INSERT INTO content_relation_projection_tasks(id,owner_type,owner_id,projector_key,source_revision,status,data)
    VALUES ('relation-legacy-task','wiki_entry','relation-legacy-entry','ai_relation_extraction_v1','old','completed','{}')`);
  const legacy = await repository.enqueueProjectionTask({ ownerType: "wiki_entry", ownerId: "relation-legacy-entry",
    projectorKey: "ai_relation_extraction_v1", sourceRevision: "new" });
  assert.equal(legacy.task.data.modelBudgetVersion, undefined, "input changes cannot fabricate a legacy budget admission marker");

  const snapshot = await store.readRadarModelBudget(identity);
  const faultBudget = createPostgresRadarModelBudgetStore({ withClient: fn => withClient(client => fn({ query: async (sql, params) => {
    const result = await client.query(sql, params);
    if (sql.includes("UPDATE wiki_pipeline_stage_checkpoints")) {
      await client.query("UPDATE content_relation_projection_tasks SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [taskId]);
    }
    return result;
  } })) });
  assert.equal((await faultBudget.writeRadarModelBudget(identity, snapshot.checkpoint, { expectedRevision: snapshot.revision })).ok, false);
  assert.equal((await store.readRadarModelBudget(identity)).revision, snapshot.revision, "ledger write rolls back when lease expires after write");
  await query("DELETE FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [ledgerKey]);
  assert.equal((await store.readRadarModelBudget(identity)).code, "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED");
  assert.equal((await query("SELECT count(*)::int AS n FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [ledgerKey])).rows[0].n, 0,
    "missing ledger must never be silently recreated");
}
module.exports = { verifyRelationModelBudget };

async function verifyCanaryAdmission({ query, withClient }) {
  const id = "canary-admission-report";
  const entry = { id, title: "灰度报告", type: "行业", renderMode: "markdown", status: "已发布", content: "已保存报告正文" };
  await query(`INSERT INTO wiki_entries (id,entry_type,status,content_hash,data)
    VALUES ($1,'行业','已发布','canary-current',$2::jsonb)`, [id, JSON.stringify(entry)]);
  const store = { query, withClient, isEnabled: () => true };
  const repository = createPostgresContentRelationRepository({ postgresWikiStore: store });
  let loseReceipt = true;
  const service = () => createContentRelationService({
    postgresWikiStore: store,
    config: { workerEnabled: true, contentConnectionsEnabled: true },
    getModelConfig: () => ({ baseUrl: "https://model.invalid", model: "fixture", apiKey: "fixture" }),
    fetchImpl: async () => assert.fail("canary admission must not run models"),
    repository: { ...repository,
      enqueueIncomingContentConnectionTasks: async () => assert.fail("bounded canary must not fan out"),
      listContentConnectionCanaryEntries: async () => [{ entryId: id, searchIndexReady: true, sourceRevision: "stale-preview" }],
      enqueueProjectionTask: async task => {
        const result = await repository.enqueueProjectionTask(task);
        if (loseReceipt) { loseReceipt = false; throw new Error("injected lost admission receipt"); }
        return result;
      }
    }
  });
  const first = await service().runConnectionCanary({ execute: true });
  assert.equal(first.results[0].status, "failed");
  const readTask = async () => (await query("SELECT * FROM content_relation_projection_tasks WHERE owner_id=$1", [id])).rows[0];
  const original = await readTask();
  assert.equal(original.source_revision, "canary-current");
  const retried = await service().runConnectionCanary({ execute: true });
  assert.equal(retried.results[0].taskId, original.id);
  assert.equal(retried.results[0].deduplicated, true);
  assert.equal(retried.results[0].status, "queued");
  await query("UPDATE content_relation_projection_tasks SET status='completed',attempts=4 WHERE id=$1", [original.id]);
  const repeated = await service().planEntryConnections(id, { sourceRevision: "forged", force: true });
  assert.equal(repeated.task.id, original.id);
  assert.equal(repeated.task.status, "completed");
  assert.equal((await readTask()).attempts, 4);
  assert.equal((await query("SELECT count(*)::int AS n FROM content_relation_projection_tasks WHERE owner_id=$1", [id])).rows[0].n, 1);
  assert.deepEqual((await query("SELECT data FROM wiki_entries WHERE id=$1", [id])).rows[0].data, entry);
}

async function verifyPlannerBudget({ query, withClient }) {
  const id = "local-budget-report", targetId = "local-budget-target";
  const entry = { id, title: "规划预算报告", type: "行业", renderMode: "markdown", status: "已发布",
    updatedAt: "2026-09-29T00:00:00.000Z", sections: { 正文: "公司提供 Alpha 产品。" } };
  for (const item of [entry, { ...entry, id: targetId, title: "对读材料" }]) {
    await query(`INSERT INTO wiki_entries (id,entry_type,status,content_hash,updated_at,data)
      VALUES ($1,'行业','已发布','local-budget-input-1',$2,$3::jsonb)`, [item.id, item.updatedAt, JSON.stringify(item)]);
  }
  const store = { query, withClient, isEnabled: () => true,
    readEntryById: async entryId => (await query("SELECT data FROM wiki_entries WHERE id=$1", [entryId])).rows[0]?.data };
  const repository = createPostgresContentRelationRepository({ postgresWikiStore: store });
  let modelCalls = 0, failWrite = true;
  const readTask = async () => (await query("SELECT * FROM content_relation_projection_tasks WHERE owner_id=$1", [id])).rows[0];
  const service = () => createContentRelationService({ postgresWikiStore: store,
    repository: { ...repository,
      readRelationOverlapCandidates: async () => [], readTemporalCandidates: async () => [], readCompanyContextCandidates: async () => [],
      hasEntryVectorIndex: async () => true, readVectorCandidates: async () => [{ id: targetId }],
      saveCandidates: async (...args) => failWrite ? { ok: false, error: "injected planner candidate save failure" } : repository.saveCandidates(...args)
    },
    config: { workerEnabled: true, contentConnectionsEnabled: true,
      modelBudget: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 600000, outputTokenLimit: 512 } },
    getModelConfig: () => ({ baseUrl: "https://model.invalid", model: "fixture", apiKey: "fixture" }),
    fetchImpl: async (_url, options) => {
      modelCalls++;
      assert.equal(JSON.parse(options.body).max_tokens, 512);
      assert.equal((await readTask()).data.localModelBudget.calls[0].status, "reserved");
      return { ok: true, json: async () => ({ usage: { total_tokens: 100 }, choices: [{ message: { content: '{"connections":[]}' } }] }) };
    }
  });
  const queued = await service().planEntryConnections(id);
  const taskId = queued.task.id;
  assert.equal((await service().runWorkerOnce({ limit: 1 })).failed, 1);
  let saved = await readTask();
  assert.equal(modelCalls, 1);
  assert.equal(saved.data.localModelBudget.calls[0].status, "succeeded");
  assert.equal(saved.data.modelCheckpointRevision, 1);
  const ledger = structuredClone(saved.data.localModelBudget);
  failWrite = false;
  await query("UPDATE content_relation_projection_tasks SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1", [taskId]);
  assert.equal((await service().runWorkerOnce({ limit: 1 })).completed, 1);
  assert.equal(modelCalls, 1);
  assert.deepEqual((await readTask()).data.localModelBudget, ledger);
  const listed = (await repository.readRecentProjectionTasks({ limit: 200 })).find(item => item.id === taskId);
  assert.equal(listed.data.localModelBudget, undefined);
  assert.ok(listed.data.localModelBudgetRevision > 0);
  assert.equal(listed.data.localModelBudgetSummary.usage.chargedCalls, 1);
  assert.equal(listed.data.localModelBudgetSummary.usage.chargedTokens, 100);
  // Actual index-style force resets scheduler attempts, but it cannot reset the frozen model ledger.
  await query("UPDATE wiki_entries SET content_hash='local-budget-input-2',data=jsonb_set(data,'{title}','\"新规划输入\"') WHERE id=$1", [id]);
  await service().enqueueEntryConnections(id, { force: true, refreshIncoming: false });
  assert.equal((await service().runWorkerOnce({ limit: 1 })).failed, 1);
  assert.equal(modelCalls, 1);
  assert.deepEqual((await readTask()).data.localModelBudget, ledger);
  assert.equal((await store.readEntryById(id)).sections.正文, entry.sections.正文);
  await query("UPDATE content_relation_projection_tasks SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1", [taskId]);
  const [task] = await repository.claimProjectionTasks({ limit: 1, includeAiExtraction: false, includeContentConnections: true });
  assert.equal(task.id, taskId);
  const execution = { taskId, executionId: task.data.executionId };
  const loaded = await repository.readProjectionModelBudget(task, execution);
  assert.equal((await repository.writeProjectionModelBudget(task, execution, { ...ledger, calls: [] }, { expectedRevision: loaded.revision })).ok, false);
  const { createRelationModelBudgetRepository } = require("../../storage/postgres/content-relation/postgres-relation-model-budget-repository.js");
  const expired = createRelationModelBudgetRepository({ postgresWikiStore: { withClient: fn => withClient(client => fn({ query: async (sql, params) => {
    const result = await client.query(sql, params);
    if (sql.includes("UPDATE content_relation_projection_tasks")) {
      await client.query("UPDATE content_relation_projection_tasks SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [taskId]);
    }
    return result;
  } })) } });
  assert.equal((await expired.writeProjectionModelBudget(task, execution, ledger, { expectedRevision: loaded.revision })).ok, false);
  assert.equal((await repository.readProjectionModelBudget(task, execution)).revision, loaded.revision);
  await query("UPDATE content_relation_projection_tasks SET data=data-'localModelBudgetVersion' WHERE id=$1", [taskId]);
  assert.equal((await repository.readProjectionModelBudget(task, execution)).code, "RELATION_MODEL_BUDGET_MIGRATION_REQUIRED");
  await query("UPDATE content_relation_projection_tasks SET status='completed' WHERE id=$1", [taskId]);
  await repository.enqueueProjectionTask({ ownerType: "wiki_entry", ownerId: id, projectorKey: task.projectorKey, sourceRevision: "changed-again" });
  saved = await readTask();
  assert.equal(saved.data.localModelBudgetVersion, undefined, "legacy tasks must not gain a new admission marker");
  assert.deepEqual(saved.data.localModelBudget, ledger);
  await query("UPDATE content_relation_projection_tasks SET status='dead_letter' WHERE id=$1", [taskId]);
}
