"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

function createFilesystemBackupArtifactRepository(deps = {}) {
  const fsApi = deps.fsApi || fs;
  const pathApi = deps.pathApi || path;
  const deployDir = pathApi.resolve(String(deps.deployDir || ""));
  if (!deps.deployDir) throw new TypeError("deployDir is required");

  async function listDeployArtifacts() {
    let dirents = [];
    try {
      dirents = await fsApi.readdir(deployDir, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
    const entries = [];
    for (const dirent of dirents) {
      const artifactPath = pathApi.join(deployDir, dirent.name);
      const stat = await fsApi.lstat(artifactPath);
      entries.push({
        name: dirent.name,
        path: artifactPath,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        isFile: stat.isFile(),
        isSymbolicLink: stat.isSymbolicLink()
      });
    }
    return entries;
  }

  async function removeArtifactGroup(group = {}) {
    const files = Array.isArray(group.files) ? group.files : [];
    if (!files.length) throw new Error("artifact group has no files");
    const validated = [];
    for (const file of files) {
      const resolved = pathApi.resolve(String(file.path || ""));
      if (pathApi.dirname(resolved) !== deployDir) throw new Error(`artifact path escapes deploy directory: ${file.name || resolved}`);
      const stat = await fsApi.lstat(resolved);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`artifact is not a regular file: ${file.name || resolved}`);
      validated.push({ source: resolved, name: pathApi.basename(resolved) });
    }
    const stagingDir = await fsApi.mkdtemp(pathApi.join(deployDir, ".retention-trash-"));
    const moved = [];
    try {
      for (const file of validated) {
        const target = pathApi.join(stagingDir, file.name);
        await fsApi.rename(file.source, target);
        moved.push({ ...file, target });
      }
    } catch (error) {
      const rollbackErrors = await rollbackMoves(moved, fsApi);
      await fsApi.rm(stagingDir, { recursive: true, force: true });
      if (rollbackErrors.length) error.rollbackErrors = rollbackErrors;
      throw error;
    }
    await fsApi.rm(stagingDir, { recursive: true, force: false });
  }

  return { deployDir, listDeployArtifacts, removeArtifactGroup };
}

async function rollbackMoves(moved, fsApi) {
  const errors = [];
  for (const file of [...moved].reverse()) {
    try {
      await fsApi.rename(file.target, file.source);
    } catch (error) {
      errors.push({ source: file.target, target: file.source, error: error?.message || String(error) });
    }
  }
  return errors;
}

module.exports = {
  createFilesystemBackupArtifactRepository,
  rollbackMoves
};
