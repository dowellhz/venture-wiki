"use strict";

const { createHash } = require("node:crypto");
const { mkdir, readFile, rename, writeFile } = require("node:fs/promises");
const path = require("node:path");

function createProspectusWorkflowArtifactStore({
  rootDir = path.join(process.cwd(), "data", "industry-prospectuses", "workflow-artifacts"),
  mkdirImpl = mkdir,
  readFileImpl = readFile,
  renameImpl = rename,
  writeFileImpl = writeFile
} = {}) {
  async function writeArtifact({ taskId, stage, value } = {}) {
    const serialized = JSON.stringify(value);
    const sha256 = createHash("sha256").update(serialized).digest("hex");
    const directory = path.join(rootDir, safeName(taskId));
    const artifactPath = path.join(directory, `${safeName(stage)}-${sha256}.json`);
    const temporaryPath = `${artifactPath}.${process.pid}.tmp`;
    await mkdirImpl(directory, { recursive: true });
    await writeFileImpl(temporaryPath, serialized, "utf8");
    await renameImpl(temporaryPath, artifactPath);
    return {
      version: 1,
      kind: "prospectus-workflow-artifact",
      stage: String(stage || ""),
      path: artifactPath,
      sha256,
      bytes: Buffer.byteLength(serialized)
    };
  }

  async function readArtifact(reference = {}) {
    if (reference.version !== 1 || reference.kind !== "prospectus-workflow-artifact" || !reference.path) return null;
    const serialized = await readFileImpl(reference.path, "utf8");
    const sha256 = createHash("sha256").update(serialized).digest("hex");
    if (sha256 !== reference.sha256) throw new Error("prospectus workflow artifact checksum mismatch");
    return JSON.parse(serialized);
  }

  return { readArtifact, writeArtifact };
}

function safeName(value) {
  return String(value || "unknown").replace(/[^a-zA-Z0-9._-]/g, "_");
}

module.exports = { createProspectusWorkflowArtifactStore };
