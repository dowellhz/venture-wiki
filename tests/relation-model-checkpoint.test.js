"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContentRelationExtractionAiService } = require("../content-relation/content-relation-extraction-ai-service.js");
const { createRelationProjectionModelContextService } = require("../content-relation/relation-projection-model-context-service.js");
const { validateRelationModelCheckpoint } = require("../content-relation/relation-model-checkpoint-contract.js");
const { createRelationModelCheckpointRepository } = require("../storage/postgres/content-relation/postgres-relation-model-checkpoint-repository.js");
const task = { id: "projection", ownerType: "wiki_entry", ownerId: "entry", projectorKey: "ai_relation_extraction_v1" };
const execution = { taskId: task.id, executionId: "lease" };
const material = { entryId: "entry", displayType: "company", title: "公司", sections: { 产品: "公司提供 Alpha 产品。" } };
const relation = { predicate: "company_offers_product", objectLabel: "Alpha", section: "产品", quote: "公司提供 Alpha 产品。", confidence: 0.9, reason: "原文" };

async function createSavedArtifact() {
  let saved = {}, calls = 0;
  const service = createContentRelationExtractionAiService({
    getModelConfig: () => ({ baseUrl: "https://model.invalid", model: "fixture", apiKey: "fixture" }),
    fetchImpl: async () => { calls++; return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ relations: [relation] }) } }] }) }; },
    recordUsage: async () => {}
  });
  const context = () => ({ modelCheckpointTaskId: task.id, checkpointData: structuredClone(saved),
    checkpoint: async patch => { saved = structuredClone(patch); return { ok: true }; } });
  await service.extractRelations(material, context());
  return { service, saved, context, calls: () => calls };
}

test("relationship model result survives a fresh context and rejects incompatible or corrupted evidence", async () => {
  const fixture = await createSavedArtifact();
  assert.deepEqual((await fixture.service.extractRelations(material, fixture.context())).relations, [relation]);
  assert.equal(fixture.calls(), 1);
  const bad = fixture.context();
  bad.checkpointData.relationExtractionModel.artifactsByStage.extracted.relations[0].quote = "不存在的证据";
  await assert.rejects(fixture.service.extractRelations(material, bad), /来源证据/);
  assert.equal(fixture.calls(), 1);
  await fixture.service.extractRelations({ ...material, title: "新输入" }, fixture.context());
  assert.equal(fixture.calls(), 2, "changed model input cannot restore the previous artifact");
});

test("relation checkpoint cannot change task, stage, completed result or unrelated namespace", async () => {
  const { saved } = await createSavedArtifact();
  assert.equal(validateRelationModelCheckpoint(task, saved).ok, true);
  const changed = structuredClone(saved);
  changed.relationExtractionModel.artifactsByStage.extracted.relations = [];
  assert.equal(validateRelationModelCheckpoint(task, changed, saved).conflict, true);
  assert.equal(validateRelationModelCheckpoint({ ...task, id: "other" }, saved).ok, false);
  assert.equal(validateRelationModelCheckpoint(task, { ...saved, "radar-model-budget-v1": {} }).ok, false);
  const oversized = structuredClone(saved);
  oversized.relationExtractionModel.failureReason = "x".repeat(280000);
  assert.equal(validateRelationModelCheckpoint(task, oversized).ok, false);
});

test("relation model context uses claimed identity and only advances a confirmed checkpoint revision", async () => {
  let writes = 0;
  const service = createRelationProjectionModelContextService({
    repository: {
      readProjectionModelCheckpoint: async () => ({ ok: true, checkpointData: {}, revision: 4 }),
      writeProjectionModelCheckpoint: async (claimed, owner, _patch, options) => {
        assert.equal(claimed, task); assert.equal(owner, execution);
        assert.equal(options.expectedRevision, writes < 2 ? 4 : 5);
        writes++;
        return writes === 1 ? { ok: false } : { ok: true, revision: 5 };
      }
    }, prepareLocalBudget: async (_task, context) => ({ ok: true, context }), prepareRadarBudget: async (job, context) => {
      assert.deepEqual(job, { id: task.id, payload: { entryId: task.ownerId } });
      assert.deepEqual(context.executionLease, { jobId: task.id, leaseId: execution.executionId });
      return { ok: true, context: { ...context, radarBusinessTaskId: "original" } };
    }
  });
  const result = await service.prepare(task, { relationExecution: execution });
  assert.equal(result.context.modelCheckpointTaskId, task.id);
  assert.equal(result.context.radarBusinessTaskId, "original");
  await result.context.checkpoint({});
  await result.context.checkpoint({});
  await result.context.checkpoint({});
  const unavailable = createRelationProjectionModelContextService({ repository: {} });
  assert.equal((await unavailable.prepare(task, { relationExecution: execution })).ok, false);
});

test("checkpoint repository rolls back a write when the lease expires before commit", async () => {
  const { saved } = await createSavedArtifact();
  const queries = []; let checks = 0;
  const tx = { query: async sql => {
    queries.push(sql);
    if (sql.includes("execution_owner")) return { rows: ++checks === 1 ? [{ owner_type: task.ownerType,
      owner_id: task.ownerId, projector_key: task.projectorKey, data: {} }] : [] };
    return { rows: sql.includes("UPDATE content_relation_projection_tasks") ? [{ id: task.id }] : [] };
  } };
  const repository = createRelationModelCheckpointRepository({ postgresWikiStore: { withClient: fn => fn(tx) } });
  const result = await repository.writeProjectionModelCheckpoint(task, execution, saved, { expectedRevision: 0 });
  assert.equal(result.ok, false);
  assert.equal(queries.at(-1), "ROLLBACK");
  assert.equal(queries.filter(sql => sql.includes("UPDATE content_relation_projection_tasks")).length, 1);
});
