const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { buildLateExecutionArtifacts } = require("../entry/entry-execution-retention.js");
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

test("late output gets an isolated content-addressed draft and source without changing current artifacts", () => {
  const original = { source: { id: "source", text: "evidence" }, draft: { id: "draft", content: "generated", sourceIds: ["source"] } };
  const before = structuredClone(original);
  const lease = { jobId: "job", leaseId: "expired" };
  const retained = buildLateExecutionArtifacts(original, lease, hash);
  assert.notEqual(retained.draft.id, "draft");
  assert.notEqual(retained.source.id, "source");
  assert.equal(retained.draft.content, "generated");
  assert.deepEqual(retained.draft.sourceIds, [retained.source.id]);
  assert.deepEqual(original, before);
  assert.deepEqual(buildLateExecutionArtifacts(original, lease, hash), retained);
  assert.notEqual(buildLateExecutionArtifacts({ ...original, draft: { ...original.draft, content: "another result" } }, lease, hash).draft.id, retained.draft.id);
});

test("late output retains all supplied evidence with remapped source references", () => {
  const source = { id: "primary", content: "main" };
  const supporting = { id: "support", content: "support body" };
  const retained = buildLateExecutionArtifacts({
    source, sources: [source, supporting],
    draft: { id: "draft", sourceIds: ["primary", "support"], content: "body" }
  }, { jobId: "job", leaseId: "old" }, hash);
  assert.equal(retained.sources.length, 2);
  assert.deepEqual(retained.draft.sourceIds, retained.sources.map(item => item.id));
  assert.equal(retained.sources[1].content, "support body");
  assert.notEqual(retained.sources[1].id, supporting.id);
});
