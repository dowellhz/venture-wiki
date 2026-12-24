"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createBorrowedOperationLockAdapter,
  createOperationLockAdapter
} = require("../ops/operation-lock-adapter.js");

test("operation lock records ownership and only releases the owner token", async () => {
  const fsApi = createMemoryLockFs();
  const lock = createOperationLockAdapter({
    lockDir: "/srv/wiki/data/deploy-operation.lock",
    fsApi,
    createToken: () => "owner-token",
    now: () => "2026-07-31T00:00:00.000Z"
  });

  const acquired = await lock.tryAcquire({ operation: "backup_retention" });
  assert.equal(acquired.acquired, true);
  assert.equal(await lock.release("wrong-token"), false);
  assert.equal(await lock.release("owner-token"), true);
});

test("operation lock reports an existing deployment lock as busy", async () => {
  const fsApi = createMemoryLockFs({ existing: true });
  const lock = createOperationLockAdapter({
    lockDir: "/srv/wiki/data/deploy-operation.lock",
    fsApi,
    createToken: () => "retention-token"
  });

  const result = await lock.tryAcquire({ operation: "backup_retention" });
  assert.equal(result.acquired, false);
  assert.deepEqual(result.metadata, { operation: "deployment" });
});

test("borrowed operation lock requires the active owner and never removes its lock", async () => {
  const fsApi = createMemoryLockFs({ existing: true, token: "deployment-token" });
  const borrowed = createBorrowedOperationLockAdapter({
    lockDir: "/srv/wiki/data/deploy-operation.lock",
    token: "deployment-token",
    fsApi
  });
  assert.deepEqual(await borrowed.tryAcquire(), {
    acquired: true,
    token: "deployment-token",
    borrowed: true
  });
  assert.equal(await borrowed.release("deployment-token"), true);
  assert.equal((await borrowed.tryAcquire()).acquired, true);

  const wrong = createBorrowedOperationLockAdapter({
    lockDir: "/srv/wiki/data/deploy-operation.lock",
    token: "wrong-token",
    fsApi
  });
  assert.equal((await wrong.tryAcquire()).acquired, false);
});

function createMemoryLockFs(options = {}) {
  const lockDir = "/srv/wiki/data/deploy-operation.lock";
  const files = new Map();
  let exists = options.existing === true;
  if (exists) {
    files.set(`${lockDir}/metadata`, JSON.stringify({ operation: "deployment" }));
    files.set(`${lockDir}/token`, `${options.token || "existing-token"}\n`);
  }
  return {
    mkdir: async (target) => {
      if (target !== lockDir) return;
      if (exists) {
        const error = new Error("exists");
        error.code = "EEXIST";
        throw error;
      }
      exists = true;
    },
    writeFile: async (target, value) => files.set(target, value),
    readFile: async (target) => {
      if (!files.has(target)) {
        const error = new Error("missing");
        error.code = "ENOENT";
        throw error;
      }
      return files.get(target);
    },
    rm: async () => {
      exists = false;
      files.clear();
    }
  };
}
