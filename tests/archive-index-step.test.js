const test = require("node:test");
const assert = require("node:assert/strict");
const { createArchiveIndexStep, shouldSkipBlockingVectorIndex } = require("../ingest-pipeline/archive-index-step.js");

test("archive index step skips blocking vector index for deep research markdown", async () => {
  let vectorCalled = false;
  const audits = [];
  const step = createArchiveIndexStep({
    materialArchive: {
      archiveMaterial: async () => "archive/path.md"
    },
    materialVectorIndexer: {
      indexMaterial: async () => {
        vectorCalled = true;
        return { ok: true };
      }
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  const source = { id: "src_1", renderMode: "markdown" };
  const material = { title: "报告", sourcePriority: "deep-research" };

  const result = await step.archiveAndIndexMaterial({ source, material, companyName: "行业报告", cleanedText: "正文" });

  assert.equal(result.ok, true);
  assert.equal(result.archivePath, "archive/path.md");
  assert.equal(vectorCalled, false);
  assert.equal(source.vectorIndex.skipped, true);
  assert.equal(audits[0].type, "postgres.vector_index.skipped");
});

test("archive index step queues normal material vector indexing without blocking", async () => {
  const audits = [];
  const step = createArchiveIndexStep({
    materialArchive: {
      archiveMaterial: async () => "/tmp/archive/src_2"
    },
    enqueuePersistedJob: async () => ({ ok: true }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  const source = { id: "src_2", title: "普通企业资料" };
  const material = { title: "普通企业资料", sourcePriority: "upload-first" };

  const result = await step.archiveAndIndexMaterial({ source, material, companyName: "普通企业", cleanedText: "正文" });

  assert.equal(result.ok, true);
  assert.equal(result.archivePath, "/tmp/archive/src_2");
  assert.equal(result.vectorIndexJob.type, "material-vector-index");
  assert.equal(result.vectorIndexJob.payload.sourceId, "src_2");
  assert.equal(source.vectorIndex.status, "queued");
  assert.equal(audits.length, 0);
});

test("shouldSkipBlockingVectorIndex detects open deep research sources", () => {
  assert.equal(shouldSkipBlockingVectorIndex({ researchPlan: { engine: "open_deep_research" } }, {}), true);
  assert.equal(shouldSkipBlockingVectorIndex({}, { sourcePriority: "deep-research" }), true);
  assert.equal(shouldSkipBlockingVectorIndex({}, { sourceType: "员工上传资料" }), false);
});

test("archive success survives unavailable audit and retains a visible warning", async () => {
  let archives = 0;
  const source = { id: "source", renderMode: "markdown" };
  const step = createArchiveIndexStep({ materialArchive: { archiveMaterial: async () => { archives++; return "/published/archive"; } },
    appendAuditEvent: async () => { throw new Error("audit unavailable"); } });
  const result = await step.archiveAndIndexMaterial({ source, material: {}, companyName: "Acme", cleanedText: "body" });
  assert.equal(result.ok, true);
  assert.equal(result.archivePath, "/published/archive");
  assert.equal(archives, 1);
  assert.equal(result.warnings[0].code, "ARCHIVE_AUDIT_UNCONFIRMED");
  assert.equal(source.archivePath, result.archivePath);
  assert.deepEqual(source.archiveWarnings, result.warnings);
});

test("archive failure preserves original error and prior path when failure audit also fails", async () => {
  const step = createArchiveIndexStep({ materialArchive: { archiveMaterial: async () => { throw Object.assign(new Error("archive limit"), { code: "MATERIAL_ARCHIVE_LIMIT_EXCEEDED" }); } },
    appendAuditEvent: async () => { throw new Error("audit unavailable"); } });
  const result = await step.archiveAndIndexMaterial({ source: { id: "source", archivePath: "/prior" }, material: {}, companyName: "Acme", cleanedText: "body" });
  assert.equal(result.ok, false);
  assert.equal(result.error, "archive limit");
  assert.equal(result.code, "MATERIAL_ARCHIVE_LIMIT_EXCEEDED");
  assert.equal(result.archivePath, "/prior");
  assert.equal(result.warnings[0].eventType, "material.archive.failure");
});

test("archive audit negative receipts are retained on source without unbounded duplicates", async () => {
  const source = { id: "s", renderMode: "markdown", archiveWarnings: [{ code: "prior", eventType: "other" }] };
  const step = createArchiveIndexStep({ materialArchive: { archiveMaterial: async () => "/archive" },
    appendAuditEvent: async () => ({ ok: false, error: "audit rejected" }) });
  for (let i = 0; i < 2; i++) assert.equal((await step.archiveAndIndexMaterial({ source, material: {}, companyName: "Acme", cleanedText: "body" })).ok, true);
  assert.equal(source.archiveWarnings.length, 2);
  assert.equal(source.archiveWarnings[1].message, "audit rejected");
});
