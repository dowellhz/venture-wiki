"use strict";

const { mkdir, readFile, rename, writeFile } = require("node:fs/promises");
const path = require("node:path");

function createProspectusOcrCheckpointStore({
  rootDir = path.join(process.cwd(), "data", "industry-prospectuses", "ocr-checkpoints")
} = {}) {
  async function readCheckpoint(documentKey) {
    try {
      const parsed = JSON.parse(await readFile(resolveCheckpointPath(rootDir, documentKey), "utf8"));
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      return null;
    }
  }

  async function writeCheckpoint(documentKey, value = {}) {
    await mkdir(rootDir, { recursive: true });
    const checkpointPath = resolveCheckpointPath(rootDir, documentKey);
    const temporaryPath = `${checkpointPath}.${process.pid}.tmp`;
    await writeFile(temporaryPath, JSON.stringify(value), "utf8");
    await rename(temporaryPath, checkpointPath);
    return checkpointPath;
  }

  function getCheckpointRef(documentKey) {
    return resolveCheckpointPath(rootDir, documentKey);
  }

  return { readCheckpoint, writeCheckpoint, getCheckpointRef };
}

function resolveCheckpointPath(rootDir, documentKey) {
  const safe = String(documentKey || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(rootDir, `${safe}.json`);
}

module.exports = { createProspectusOcrCheckpointStore };
