"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createProspectusWorkflowArtifactStore
} = require("../industry-prospectus/prospectus-workflow-artifact-store.js");

test("prospectus workflow artifact store writes an atomic content-addressed reference", async () => {
  const files = new Map();
  const store = createProspectusWorkflowArtifactStore({
    rootDir: "/virtual/prospectus-artifacts",
    mkdirImpl: async () => {},
    writeFileImpl: async (file, value) => files.set(file, value),
    renameImpl: async (from, to) => {
      files.set(to, files.get(from));
      files.delete(from);
    },
    readFileImpl: async (file) => files.get(file)
  });
  const value = { parsed: { metadata: { companyName: "稳定公司" }, pages: [{ page: 1, text: "正文" }] } };

  const reference = await store.writeArtifact({ taskId: "prospectus:1", stage: "prospectus-parse", value });

  assert.equal(reference.kind, "prospectus-workflow-artifact");
  assert.match(reference.path, /prospectus_1\/prospectus-parse-[a-f0-9]{64}\.json$/);
  assert.deepEqual(await store.readArtifact(reference), value);
});

test("prospectus workflow artifact store rejects a corrupted artifact", async () => {
  const store = createProspectusWorkflowArtifactStore({
    rootDir: "/virtual/prospectus-artifacts",
    mkdirImpl: async () => {},
    writeFileImpl: async () => {},
    renameImpl: async () => {},
    readFileImpl: async () => JSON.stringify({ changed: true })
  });

  await assert.rejects(store.readArtifact({
    version: 1,
    kind: "prospectus-workflow-artifact",
    path: "/virtual/prospectus-artifacts/value.json",
    sha256: "not-the-content-hash"
  }), /checksum mismatch/);
});
