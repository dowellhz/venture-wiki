"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

function createOperationLockAdapter(deps = {}) {
  const fsApi = deps.fsApi || fs;
  const lockDir = path.resolve(String(deps.lockDir || ""));
  const now = typeof deps.now === "function" ? deps.now : () => new Date().toISOString();
  const createToken = typeof deps.createToken === "function" ? deps.createToken : () => crypto.randomUUID();
  if (!deps.lockDir) throw new TypeError("lockDir is required");

  async function tryAcquire(metadata = {}) {
    const token = createToken();
    try {
      await fsApi.mkdir(path.dirname(lockDir), { recursive: true });
      await fsApi.mkdir(lockDir);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      return { acquired: false, metadata: await readExistingMetadata(fsApi, lockDir) };
    }
    try {
      await fsApi.writeFile(path.join(lockDir, "token"), `${token}\n`, "utf8");
      await fsApi.writeFile(path.join(lockDir, "metadata"), JSON.stringify({ ...metadata, startedAt: now() }), "utf8");
      return { acquired: true, token };
    } catch (error) {
      await fsApi.rm(lockDir, { recursive: true, force: true });
      throw error;
    }
  }

  async function release(token) {
    if (!token) return false;
    let owner = "";
    try {
      owner = String(await fsApi.readFile(path.join(lockDir, "token"), "utf8")).trim();
    } catch (error) {
      if (error?.code === "ENOENT") return false;
      throw error;
    }
    if (owner !== token) return false;
    await fsApi.rm(lockDir, { recursive: true, force: true });
    return true;
  }

  return { lockDir, tryAcquire, release };
}

function createBorrowedOperationLockAdapter(deps = {}) {
  const fsApi = deps.fsApi || fs;
  const lockDir = path.resolve(String(deps.lockDir || ""));
  const expectedToken = String(deps.token || "").trim();
  if (!deps.lockDir) throw new TypeError("lockDir is required");
  if (!expectedToken) throw new TypeError("token is required");

  async function tryAcquire() {
    try {
      const owner = String(await fsApi.readFile(path.join(lockDir, "token"), "utf8")).trim();
      if (owner === expectedToken) return { acquired: true, token: expectedToken, borrowed: true };
      return { acquired: false, metadata: await readExistingMetadata(fsApi, lockDir) };
    } catch (error) {
      if (error?.code === "ENOENT") return { acquired: false, metadata: null };
      throw error;
    }
  }

  async function release(token) {
    return token === expectedToken;
  }

  return { lockDir, tryAcquire, release };
}

async function readExistingMetadata(fsApi, lockDir) {
  try {
    return JSON.parse(await fsApi.readFile(path.join(lockDir, "metadata"), "utf8"));
  } catch {
    return null;
  }
}

module.exports = {
  createBorrowedOperationLockAdapter,
  createOperationLockAdapter,
  readExistingMetadata
};
