"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const COMMIT = "a".repeat(40);

test("deployment version finalizer atomically records a verified main commit", async () => {
  const { createDeploymentVersionFinalizer } = await import("../scripts/deployment-version-finalizer.mjs");
  const fileSystem = createMemoryFileSystem();
  const finalizer = createDeploymentVersionFinalizer({
    fileSystem,
    processId: 7,
    now: () => "2026-07-31T00:00:00.000Z",
    fetchImpl: async () => healthResponse(COMMIT)
  });

  const result = await finalizer.finalize({
    rootDir: "/app",
    commit: COMMIT,
    ref: "main",
    baseUrl: "http://127.0.0.1:1234"
  });

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(fileSystem.files.get("/app/.deployment-version.json")), {
    commit: COMMIT,
    ref: "main",
    deployedAt: "2026-07-31T00:00:00.000Z",
    runtimeUnits: expectedRuntimeUnits()
  });
  assert.equal(fileSystem.files.has("/app/.deployment-version.json.tmp.7"), false);
});

test("deployment version finalizer restores previous metadata when verification fails", async () => {
  const { createDeploymentVersionFinalizer } = await import("../scripts/deployment-version-finalizer.mjs");
  const previous = JSON.stringify({ commit: "b".repeat(40), ref: "main" });
  const fileSystem = createMemoryFileSystem({
    "/app/.deployment-version.json": previous
  });
  const finalizer = createDeploymentVersionFinalizer({
    fileSystem,
    processId: 8,
    fetchImpl: async () => healthResponse("c".repeat(40))
  });

  const result = await finalizer.finalize({
    rootDir: "/app",
    commit: COMMIT,
    ref: "main",
    baseUrl: "http://127.0.0.1:1234"
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /did not expose/);
  assert.equal(fileSystem.files.get("/app/.deployment-version.json"), previous);
  assert.equal(fileSystem.files.has("/app/.deployment-version.json.rollback.8"), false);
});

test("deployment version finalizer rejects non-main and abbreviated commits", async () => {
  const { createDeploymentVersionFinalizer } = await import("../scripts/deployment-version-finalizer.mjs");
  const finalizer = createDeploymentVersionFinalizer({
    fileSystem: createMemoryFileSystem(),
    fetchImpl: async () => healthResponse(COMMIT)
  });

  assert.equal((await finalizer.finalize({
    rootDir: "/app",
    commit: "abc123",
    ref: "main",
    baseUrl: "http://127.0.0.1:1234"
  })).ok, false);
  assert.equal((await finalizer.finalize({
    rootDir: "/app",
    commit: COMMIT,
    ref: "feature",
    baseUrl: "http://127.0.0.1:1234"
  })).ok, false);
});

function createMemoryFileSystem(initial = {}) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    access: async (file) => {
      if (files.has(file)) return;
      const error = new Error("missing");
      error.code = "ENOENT";
      throw error;
    },
    copyFile: async (source, target) => {
      files.set(target, files.get(source));
    },
    writeFile: async (file, value) => {
      files.set(file, String(value));
    },
    rename: async (source, target) => {
      if (!files.has(source)) throw new Error(`missing source: ${source}`);
      files.set(target, files.get(source));
      files.delete(source);
    },
    unlink: async (file) => {
      if (files.delete(file)) return;
      const error = new Error("missing");
      error.code = "ENOENT";
      throw error;
    }
  };
}

function healthResponse(commit) {
  return {
    ok: true,
    json: async () => ({
      ok: true,
      kind: "liveness",
      deployment: { commit, ref: "main" },
      runtimeUnit: {
        name: "wiki-api",
        contractVersion: "1",
        capabilityVersion: "1"
      }
    })
  };
}

function expectedRuntimeUnits() {
  return Object.fromEntries([
    "content-worker",
    "knowledge-maintenance-worker",
    "radar-cn-worker",
    "radar-overseas-worker",
    "report-delivery-worker",
    "wiki-api"
  ].map((name) => [name, { contractVersion: "1", capabilityVersion: "1" }]));
}
