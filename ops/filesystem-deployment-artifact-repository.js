"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

function createFilesystemDeploymentArtifactRepository(deps = {}) {
  const fsApi = deps.fsApi || fs;
  const projectDir = path.resolve(String(deps.projectDir || ""));
  if (!deps.projectDir) throw new TypeError("projectDir is required");
  const roots = {
    release: path.join(projectDir, "releases"),
    dependency: path.join(projectDir, "dependencies")
  };

  async function listArtifacts() {
    const releases = await listRoot("release");
    const dependencies = await listRoot("dependency");
    return [...releases, ...dependencies];
  }

  async function listRoot(kind) {
    let entries;
    try {
      entries = await fsApi.readdir(roots[kind], { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
    const directories = entries.filter((entry) => entry.isDirectory() && isSafeName(entry.name));
    return Promise.all(directories.map(async (entry) => {
      const artifactPath = path.join(roots[kind], entry.name);
      const stat = await fsApi.stat(artifactPath);
      return {
        kind,
        name: entry.name,
        path: artifactPath,
        modifiedAt: stat.mtimeMs,
        totalBytes: await directorySize(fsApi, artifactPath),
        dependencyName: kind === "release" ? await readDependencyName(fsApi, artifactPath, roots.dependency) : ""
      };
    }));
  }

  async function removeArtifact(artifact) {
    const root = roots[artifact?.kind];
    if (!root || !isSafeName(artifact?.name)) throw new Error("unsafe deployment artifact target");
    const target = path.resolve(root, artifact.name);
    if (path.dirname(target) !== root || target !== path.resolve(String(artifact.path || target))) {
      throw new Error("deployment artifact target escaped its version root");
    }
    await fsApi.rm(target, { recursive: true, force: false });
  }

  return { listArtifacts, removeArtifact };
}

async function readDependencyName(fsApi, releaseDir, dependenciesDir) {
  try {
    const link = await fsApi.readlink(path.join(releaseDir, "node_modules"));
    const resolved = path.resolve(releaseDir, link);
    if (path.basename(resolved) !== "node_modules") return "";
    const dependencyDir = path.dirname(resolved);
    return path.dirname(dependencyDir) === dependenciesDir && isSafeName(path.basename(dependencyDir))
      ? path.basename(dependencyDir)
      : "";
  } catch {
    return "";
  }
}

async function directorySize(fsApi, root) {
  let total = 0;
  const entries = await fsApi.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const target = path.join(root, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) total += await directorySize(fsApi, target);
    else if (entry.isFile()) total += Number((await fsApi.stat(target)).size) || 0;
  }
  return total;
}

function isSafeName(value) {
  const name = String(value || "");
  return Boolean(name) && name !== "." && name !== ".." && !name.startsWith(".") && !name.includes("/");
}

module.exports = {
  createFilesystemDeploymentArtifactRepository,
  directorySize,
  isSafeName,
  readDependencyName
};
