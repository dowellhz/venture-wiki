"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

function createDiskUsageReader(deps = {}) {
  const fsApi = deps.fsApi || fs;
  const rootDir = path.resolve(String(deps.rootDir || "/"));
  const deployDir = path.resolve(String(deps.deployDir || ""));
  if (!deps.deployDir) throw new TypeError("deployDir is required");

  async function read(options = {}) {
    const stats = await fsApi.statfs(rootDir);
    const blockSize = Number(stats.bsize || stats.frsize || 0);
    const totalBytes = Number(stats.blocks || 0) * blockSize;
    const availableBytes = Number(stats.bavail || 0) * blockSize;
    const expectedBackupBytes = options.backupRequired === false
      ? 0
      : await estimateBackupBytes(options.minBackupEstimateBytes);
    return { totalBytes, availableBytes, expectedBackupBytes };
  }

  async function estimateBackupBytes(minimum = 0) {
    let largest = 0;
    let digestBytes = 0;
    try {
      const entries = await fsApi.readdir(deployDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !/^postgres-\d{8}-\d{6}\.dump(?:\.sha256)?$/.test(entry.name)) continue;
        const stat = await fsApi.lstat(path.join(deployDir, entry.name));
        if (stat.isSymbolicLink()) continue;
        if (entry.name.endsWith(".sha256")) digestBytes = Math.max(digestBytes, Number(stat.size) || 0);
        else largest = Math.max(largest, Number(stat.size) || 0);
      }
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const stateBytes = await liveStateBytes();
    return Math.max(largest, Number(minimum) || 0) + stateBytes + digestBytes;
  }

  async function liveStateBytes() {
    if (!deps.stateFile) return 0;
    try {
      const state = await fsApi.stat(deps.stateFile);
      return state.isFile() ? Number(state.size) : 0;
    } catch (error) {
      if (error?.code === "ENOENT") return 0;
      throw error;
    }
  }

  return { read, estimateBackupBytes };
}

module.exports = {
  createDiskUsageReader
};
