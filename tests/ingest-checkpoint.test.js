const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createIngestCheckpointManager,
  buildIngestMaterialCheckpointKey,
  buildCompanyResearchGroupCheckpoint,
  markCompanyResearchGroupsAnalyzed,
  summarizeCompanyResearchGroupProgress
} = require("../ingest-pipeline/ingest-checkpoint.js");

test("ingest checkpoint manager stores cloned material checkpoints", async () => {
  let persisted = null;
  const manager = createIngestCheckpointManager({
    checkpoint: async (patch) => {
      persisted = patch;
    }
  });
  const material = { title: "测试资料", publicPages: [{ url: "https://example.com" }] };

  await manager.patchMaterial("material_1", { preparedMaterial: material });
  material.publicPages[0].url = "https://changed.example.com";

  assert.equal(manager.getMaterial("material_1").preparedMaterial.publicPages[0].url, "https://example.com");
  assert.equal(persisted.ingestMaterials.material_1.preparedMaterial.publicPages[0].url, "https://example.com");
});

test("ingest checkpoint key prefers source fingerprint", () => {
  assert.equal(buildIngestMaterialCheckpointKey({ title: "A" }, 2, () => "abc123"), "material_abc123");
  assert.equal(buildIngestMaterialCheckpointKey({ title: "A" }, 2), "material_2");
});

test("company research group checkpoint derives resumable group state from plan", () => {
  const checkpoint = buildCompanyResearchGroupCheckpoint({
    groups: [
      { key: "business", label: "产品业务", fields: ["产品服务"], priority: 92, status: "weak", reason: "覆盖不足" },
      { key: "identity", label: "基础信息", fields: ["公司名称"], priority: 100, status: "sufficient", reason: "已有材料" }
    ],
    queries: [
      { group: "business", section: "产品业务", query: "测试公司 产品" }
    ]
  });

  assert.equal(checkpoint.status, "planned");
  assert.equal(checkpoint.groups.business.status, "planned");
  assert.equal(checkpoint.groups.business.queryCount, 1);
  assert.deepEqual(checkpoint.groups.business.queries, ["测试公司 产品"]);
  assert.equal(checkpoint.groups.identity.status, "sufficient");
});

test("company research group checkpoint marks unfinished groups analyzed", () => {
  const checkpoint = buildCompanyResearchGroupCheckpoint({
    groups: [
      { key: "business", label: "产品业务", status: "weak" },
      { key: "identity", label: "基础信息", status: "sufficient" }
    ]
  });

  const next = markCompanyResearchGroupsAnalyzed(checkpoint, { sourceId: "src1", draftId: "draft1" });

  assert.equal(next.status, "analyzed");
  assert.equal(next.groups.business.status, "analyzed");
  assert.deepEqual(next.groups.business.sourceIds, ["src1"]);
  assert.equal(next.groups.business.draftId, "draft1");
  assert.equal(next.groups.identity.status, "sufficient");
});

test("company research group checkpoint does not report source coverage as sufficient when final fields are empty", () => {
  const checkpoint = buildCompanyResearchGroupCheckpoint({
    groups: [{
      key: "current_financing",
      label: "本轮融资",
      fields: ["本轮融资"],
      status: "sufficient"
    }]
  });

  const next = markCompanyResearchGroupsAnalyzed(checkpoint, {
    sourceId: "src1",
    draftId: "draft1",
    draft: { sections: { 本轮融资: "" } }
  });

  assert.equal(next.groups.current_financing.status, "analyzed");
  assert.equal(next.groups.current_financing.outputStatus, "missing");
  assert.deepEqual(next.groups.current_financing.missingOutputFields, ["本轮融资"]);
});

test("company research group checkpoint summarizes active group progress", () => {
  const checkpoint = buildCompanyResearchGroupCheckpoint({
    groups: [
      { key: "business", label: "产品业务", status: "weak", priority: 92 },
      { key: "identity", label: "基础信息", status: "sufficient", priority: 100 }
    ]
  });

  const summary = summarizeCompanyResearchGroupProgress(checkpoint);

  assert.equal(summary.key, "business");
  assert.equal(summary.label, "产品业务");
  assert.equal(summary.status, "planned");
  assert.equal(summary.doneCount, 1);
  assert.equal(summary.totalCount, 2);
  assert.equal(summary.summary, "1/2");
});

test("checkpoint write rejection preserves confirmed state and prevents dependent queued writes", async () => {
  let writes = 0;
  const context = { checkpointData: { ingestMaterials: { material: { draftId: "saved" } } },
    checkpoint: async () => { writes += 1; return { ok: false, error: "database unavailable" }; } };
  const manager = createIngestCheckpointManager(context);
  const results = await Promise.allSettled([
    manager.patchMaterial("material", { modelIntent: "unconfirmed" }),
    manager.patchMaterial("material", { modelResult: "must not advance" })
  ]);
  assert.equal(results.every(result => result.status === "rejected"), true);
  assert.equal(writes, 1);
  assert.deepEqual(manager.getMaterial("material"), { draftId: "saved" });
  assert.deepEqual(context.checkpointData.ingestMaterials.material, { draftId: "saved" });
  context.checkpoint = async () => ({ ok: true });
  await manager.patchMaterial("material", { modelIntent: "confirmed retry" });
  assert.equal(manager.getMaterial("material").modelIntent, "confirmed retry");
  assert.equal(manager.getMaterial("material").modelResult, undefined);
});

test("concurrent material checkpoints merge after persistence and cannot be changed through readers", async () => {
  let release;
  let started;
  const began = new Promise(resolve => { started = resolve; });
  const barrier = new Promise(resolve => { release = resolve; });
  const snapshots = [];
  const context = { checkpoint: async patch => {
    snapshots.push(patch);
    if (snapshots.length === 1) { started(); await barrier; }
    return { ok: true };
  } };
  const manager = createIngestCheckpointManager(context);
  const input = { source: { id: "original" } };
  const first = manager.patchMaterial("a", input);
  input.source.id = "changed by caller";
  await began;
  const second = manager.patchMaterial("b", { draftId: "draft" });
  assert.deepEqual(manager.getMaterial("a"), {});
  assert.equal(snapshots.length, 1);
  release();
  await Promise.all([first, second]);
  assert.equal(snapshots[1].ingestMaterials.a.source.id, "original");
  assert.equal(snapshots[1].ingestMaterials.b.draftId, "draft");
  manager.getMaterial("a").source.id = "external mutation";
  snapshots[0].ingestMaterials.a.source.id = "callback mutation";
  assert.equal(manager.getMaterial("a").source.id, "original");
});

test("checkpoint conflicts and thrown persistence errors never mark a stage complete", async () => {
  for (const persist of [async () => false, async () => ({ conflict: true }), async () => { throw new Error("write lost"); }]) {
    const manager = createIngestCheckpointManager({ checkpoint: persist });
    await assert.rejects(manager.patchMaterial("material", { completed: true }));
    assert.deepEqual(manager.getMaterial("material"), {});
  }
});

test("uncertain checkpoint persistence requires reload before further writes", async () => {
  let stored;
  let writes = 0;
  const context = { checkpoint: async patch => {
    writes += 1;
    stored = patch;
    throw new Error("connection lost after commit");
  } };
  const manager = createIngestCheckpointManager(context);
  await assert.rejects(manager.patchMaterial("a", { analysisResult: { draftId: "retained" } }), /connection lost/);
  context.checkpoint = async () => { writes += 1; };
  await assert.rejects(manager.patchMaterial("a", { nextStep: "publish" }), /connection lost/);
  assert.equal(writes, 1);
  const resumed = createIngestCheckpointManager({ checkpointData: stored, checkpoint: async patch => { stored = patch; } });
  await resumed.patchMaterial("a", { nextStep: "publish" });
  assert.equal(stored.ingestMaterials.a.analysisResult.draftId, "retained");
});

test("checkpoint conflict requires reload instead of retrying an obsolete snapshot", async () => {
  let writes = 0;
  const context = { checkpointData: { ingestMaterials: { a: { draftId: "old" } } },
    checkpoint: async () => { writes += 1; return { conflict: true }; } };
  const manager = createIngestCheckpointManager(context);
  await assert.rejects(manager.patchMaterial("a", { nextStep: "audit" }), { code: "conflict" });
  context.checkpoint = async () => { writes += 1; return { ok: true }; };
  await assert.rejects(manager.patchMaterial("b", { prepared: true }), { code: "conflict" });
  assert.equal(writes, 1);
  assert.equal(manager.getMaterial("a").draftId, "old");
});
