"use strict";

const fs = require("node:fs");
const path = require("node:path");

function createWorkerHealthStore({
  filePath,
  now = () => new Date().toISOString(),
  fsPromises = fs.promises
} = {}) {
  let snapshot = {};

  async function update(patch = {}) {
    snapshot = { ...snapshot, ...patch, updatedAt: now() };
    if (!filePath) return snapshot;
    await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.${process.pid}.tmp`;
    await fsPromises.writeFile(temporaryPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
    await fsPromises.rename(temporaryPath, filePath);
    return snapshot;
  }

  function read() {
    return { ...snapshot };
  }

  return { read, update };
}

function readWorkerHealthSync(filePath, {
  readFileSync = fs.readFileSync,
  nowMs = Date.now(),
  staleAfterMs = 30_000
} = {}) {
  try {
    const snapshot = JSON.parse(readFileSync(filePath, "utf8"));
    const updatedAtMs = Date.parse(snapshot.updatedAt || snapshot.lastPollAt || "");
    const stale = !Number.isFinite(updatedAtMs) || nowMs - updatedAtMs > staleAfterMs;
    return { ...snapshot, status: stale ? "stale" : (snapshot.status || snapshot.state || "running"), stale };
  } catch (error) {
    return {
      status: "unavailable",
      stale: true,
      error: error?.code === "ENOENT" ? "worker health file missing" : String(error?.message || error)
    };
  }
}

module.exports = { createWorkerHealthStore, readWorkerHealthSync };
