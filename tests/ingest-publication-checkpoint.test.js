const test = require("node:test");
const assert = require("node:assert/strict");
const { publicationRequestIdentity, restorePublicationCheckpoint, savePublicationCheckpoint } = require("../ingest/ingest-publication-checkpoint.js");
const { createIngestResultPersistenceService } = require("../ingest/ingest-result-persistence-service.js");
const { createIngestMaterialsOrchestrationService } = require("../ingest/ingest-materials-orchestration-service.js");

const payload = { companyName: "Recovery", background: true, materials: [{ title: "Evidence", text: "source", path: "https://example.test" }] };
const artifacts = () => ({ state: { entries: [{ id: "entry", title: "Recovery", type: "公司", sourceIds: ["source"] }],
  sources: [{ id: "source", parsedText: "evidence" }], drafts: [], pipeline: [] },
  ingestResults: [{ source: { id: "source", parsedText: "evidence" }, draft: { id: "draft", sourceIds: ["source"] },
    autoApproval: { ok: true, entryId: "entry", publicationEffects: { id: "effects", event: { draftId: "draft" } } } }] });
function context(checkpoint = async () => ({ ok: true })) {
  const result = { executionLease: { jobId: "job", leaseId: "first" }, checkpoint };
  result.ingestPublicationIdentity = publicationRequestIdentity(payload, result);
  return result;
}

test("publication checkpoint stores only relevant records and isolates mutations", async () => {
  const ctx = context(), { state, ingestResults } = artifacts();
  state.entries.push({ id: "unrelated", body: "private" }); state.sources.push({ id: "unrelated", parsedText: "private" });
  await savePublicationCheckpoint(ctx, state, ingestResults);
  state.entries[0].title = "changed"; ingestResults[0].draft.id = "changed";
  const saved = restorePublicationCheckpoint(ctx);
  assert.equal(saved.state.entries.length, 1); assert.equal(saved.state.sources.length, 1);
  assert.equal(saved.state.entries[0].title, "Recovery"); assert.equal(saved.ingestResults[0].draft.id, "draft");
  saved.state.entries[0].title = "another";
  assert.equal(restorePublicationCheckpoint(ctx).state.entries[0].title, "Recovery");
});

test("publication checkpoint rejects different job, request, version and corrupted snapshot", async () => {
  const ctx = context(), { state, ingestResults } = artifacts();
  await savePublicationCheckpoint(ctx, state, ingestResults);
  for (const patch of [{ jobId: "other" }, { inputHash: "different" }, { version: 2 }, { contentHash: "broken" }]) {
    assert.throws(() => restorePublicationCheckpoint({ ...ctx, checkpointData: { ingestPublication: { ...ctx.checkpointData.ingestPublication, ...patch } } }),
      { code: "INGEST_PUBLICATION_CHECKPOINT_CONFLICT" });
  }
  const renewed = { ...ctx, executionLease: { jobId: "job", leaseId: "second" } };
  renewed.ingestPublicationIdentity = publicationRequestIdentity({ ...payload, background: false }, renewed);
  assert.ok(restorePublicationCheckpoint(renewed));
});

test("checkpoint rejection stops publication before repository writes", async () => {
  const ctx = context(async () => ({ ok: false, error: "storage offline" }));
  const service = createIngestResultPersistenceService({ ingestStateRepository: { mode: "repository",
    commitResults: async () => assert.fail("must not retain after failed checkpoint"),
    commitApproval: async () => assert.fail("must not publish after failed checkpoint") }, audit: { record: async () => {} } });
  await assert.rejects(service.persistIngestResultsWithStaleRetry({ ...artifacts(), context: ctx, options: { executionLease: ctx.executionLease } }), /storage offline/);
  assert.equal(ctx.checkpointData, undefined);
});

test("real orchestration resumes frozen publication before loading, searching or generating", async () => {
  let durable, generations = 0, writes = 0, invariants = 0;
  const commits = [], leases = [];
  function service(restarted) {
    const repository = { mode: "repository", loadContext: async () => {
      assert.equal(restarted, false, "resume must not load changed state"); return { entries: [], sources: [], drafts: [], pipeline: [] };
    }, commitResults: async (_results, options) => { leases.push(options.executionLease.leaseId); return { ok: true }; },
    commitApproval: async input => {
      commits.push(structuredClone(input));
      if (!restarted) { writes++; throw new Error("connection lost after commit"); }
      return { ok: true, duplicate: true, entryId: "entry", publicationVersion: { ok: true, id: "version", versionNo: 1 } };
    } };
    const persistence = createIngestResultPersistenceService({ ingestStateRepository: repository,
      enforceApprovedIngestEntries: () => { invariants++; return []; }, audit: { record: async () => {} } });
    return createIngestMaterialsOrchestrationService({ ingestStateRepository: repository,
      audit: { record: async () => {} }, enrichMaterialWithPublicInfo: async material => {
        assert.equal(restarted, false); return material;
      }, ingestMaterial: async state => {
        generations++; const data = artifacts(); Object.assign(state, data.state); return data.ingestResults[0];
      }, persistIngestResultsWithStaleRetry: persistence.persistIngestResultsWithStaleRetry,
      enqueueVectorIndexJobsFromResults: async () => {}, reportCompanyResearchGroupProgress: () => {},
      timeCompanyGeneration: async (_a, _b, _c, _d, run) => run(), throwIfAborted: () => {}, now: () => "2026-09-29T00:00:00Z" });
  }
  const first = context(async patch => { durable = { ...durable, ...structuredClone(patch) }; return { ok: true }; });
  await assert.rejects(service(false).ingestMaterials(payload, first), /connection lost/);
  assert.ok(durable.ingestPublication);
  const second = { executionLease: { jobId: "job", leaseId: "second" }, checkpointData: structuredClone(durable),
    checkpoint: async () => assert.fail("frozen publication must not be replaced") };
  const result = await service(true).ingestMaterials(payload, second);
  assert.equal(result.ok, true); assert.equal(result.publicationVersion.id, "version");
  assert.equal(generations, 1); assert.equal(writes, 1); assert.equal(invariants, 1);
  assert.deepEqual(leases, ["first", "second"]);
  const { executionLease: firstLease, ...firstInput } = commits[0];
  const { executionLease: secondLease, ...secondInput } = commits[1];
  assert.deepEqual(firstInput, secondInput); assert.notDeepEqual(firstLease, secondLease);
});
