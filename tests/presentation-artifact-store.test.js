"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPresentationArtifactStore } = require("../storage/presentation/presentation-artifact-store.js");

test("presentation artifact store writes plan and pptx atomically through injected filesystem", async () => {
  const files = new Map();
  const fs = {
    mkdir: async () => {},
    writeFile: async (file, value) => files.set(file, Buffer.from(value)),
    rename: async (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    readFile: async (file, encoding) => encoding ? files.get(file).toString(encoding) : files.get(file)
  };
  const store = createPresentationArtifactStore({ dataDir: "/data", fs, randomId: () => "tmp" });

  const saved = await store.writeArtifact({ artifactId: "artifact_1", plan: { slides: [1] }, buffer: Buffer.from("pptx") });

  assert.equal(saved.planPath, "objects/presentations/artifact_1/plan.json");
  assert.equal(saved.pptxPath, "objects/presentations/artifact_1/presentation.pptx");
  assert.deepEqual(await store.readPlan(saved.planPath), { slides: [1] });
  assert.equal((await store.readPptx(saved.pptxPath)).toString(), "pptx");
  assert.equal(files.size, 2);
});

test("presentation artifact store rejects paths outside its root", async () => {
  const store = createPresentationArtifactStore({
    dataDir: "/data",
    fs: { readFile: async () => Buffer.alloc(0) }
  });
  await assert.rejects(() => store.readPptx("../secret"), /invalid presentation artifact path/);
});

test("presentation artifact store can retain a diagnostic plan without a PPTX", async () => {
  const files = new Map();
  const fs = {
    mkdir: async () => {},
    writeFile: async (file, value) => files.set(file, Buffer.from(value)),
    rename: async (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    readFile: async (file, encoding) => encoding ? files.get(file).toString(encoding) : files.get(file)
  };
  const store = createPresentationArtifactStore({ dataDir: "/data", fs, randomId: () => "tmp" });

  const saved = await store.writePlan({
    artifactId: "failed_artifact",
    plan: { slides: [], presentationQuality: { status: "failed" } }
  });

  assert.equal(saved.planPath, "objects/presentations/failed_artifact/plan.json");
  assert.equal((await store.readPlan(saved.planPath)).presentationQuality.status, "failed");
  assert.equal(files.size, 1);
});
