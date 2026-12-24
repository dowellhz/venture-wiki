"use strict";

const { readdir, stat, unlink } = require("node:fs/promises");
const path = require("node:path");

const ARTIFACT_FILE_PATTERN = /^[a-zA-Z0-9._-]+-[a-f0-9]{64}\.json$/;

function createProspectusWorkflowArtifactRetentionService({
  rootDir,
  readReferencedPaths = async () => [],
  readdirImpl = readdir,
  statImpl = stat,
  unlinkImpl = unlink
} = {}) {
  const configuredRoot = String(rootDir || "").trim();
  if (!configuredRoot) throw new TypeError("rootDir is required");
  const resolvedRoot = path.resolve(configuredRoot);

  async function preview(options = {}) {
    return inspectCandidates({ ...options, includeCandidates: false });
  }

  async function cleanup(options = {}) {
    const inspection = await inspectCandidates({ ...options, includeCandidates: true });
    const deletedPaths = [];
    const failed = [];
    for (const candidate of inspection.candidates) {
      await unlinkImpl(candidate.path).then(() => {
        deletedPaths.push(candidate.path);
      }).catch((error) => {
        failed.push({ path: candidate.path, error: error?.message || String(error) });
      });
    }
    return {
      ...withoutCandidates(inspection),
      deletedFiles: deletedPaths.length,
      deletedBytes: inspection.candidates
        .filter((candidate) => deletedPaths.includes(candidate.path))
        .reduce((total, candidate) => total + candidate.bytes, 0),
      deletedPaths,
      failed
    };
  }

  async function inspectCandidates({
    maxAgeMs = 30 * 24 * 60 * 60 * 1000,
    maxFiles = 100,
    maxBytes = 256 * 1024 * 1024,
    nowMs = Date.now(),
    includeCandidates = false
  } = {}) {
    const referenced = new Set(
      (await readReferencedPaths())
        .map((value) => safeArtifactPath(resolvedRoot, value))
        .filter(Boolean)
    );
    const artifacts = await listArtifacts(resolvedRoot, { readdirImpl, statImpl });
    const eligible = artifacts
      .filter((artifact) => nowMs - artifact.mtimeMs > maxAgeMs)
      .filter((artifact) => !referenced.has(artifact.path))
      .sort((a, b) => a.mtimeMs - b.mtimeMs || a.path.localeCompare(b.path));
    const candidates = takeWithinLimits(eligible, { maxFiles, maxBytes });
    const result = {
      scannedFiles: artifacts.length,
      referencedFiles: artifacts.filter((artifact) => referenced.has(artifact.path)).length,
      eligibleFiles: eligible.length,
      eligibleBytes: eligible.reduce((total, artifact) => total + artifact.bytes, 0),
      selectedFiles: candidates.length,
      selectedBytes: candidates.reduce((total, artifact) => total + artifact.bytes, 0),
      capped: candidates.length < eligible.length
    };
    return includeCandidates ? { ...result, candidates } : result;
  }

  return { cleanup, preview };
}

async function listArtifacts(rootDir, { readdirImpl, statImpl }) {
  const taskDirectories = await safeReadDir(readdirImpl, rootDir);
  const artifacts = [];
  for (const taskDirectory of taskDirectories.filter((entry) => entry.isDirectory())) {
    const directory = path.join(rootDir, taskDirectory.name);
    const entries = await safeReadDir(readdirImpl, directory);
    for (const entry of entries) {
      if (!entry.isFile() || !ARTIFACT_FILE_PATTERN.test(entry.name)) continue;
      const artifactPath = safeArtifactPath(rootDir, path.join(directory, entry.name));
      if (!artifactPath) continue;
      const metadata = await statImpl(artifactPath).catch(() => null);
      if (!metadata?.isFile()) continue;
      artifacts.push({
        path: artifactPath,
        bytes: Number(metadata.size || 0),
        mtimeMs: Number(metadata.mtimeMs || 0)
      });
    }
  }
  return artifacts;
}

async function safeReadDir(readdirImpl, directory) {
  return readdirImpl(directory, { withFileTypes: true }).catch((error) => {
    if (error?.code === "ENOENT") return [];
    throw error;
  });
}

function safeArtifactPath(rootDir, value) {
  const candidate = path.resolve(String(value || ""));
  return candidate.startsWith(rootDir + path.sep) ? candidate : "";
}

function takeWithinLimits(candidates, { maxFiles, maxBytes }) {
  const fileLimit = Math.max(0, Math.floor(Number(maxFiles) || 0));
  const byteLimit = Math.max(0, Math.floor(Number(maxBytes) || 0));
  const selected = [];
  let selectedBytes = 0;
  for (const candidate of candidates) {
    if (selected.length >= fileLimit) break;
    if (selectedBytes + candidate.bytes > byteLimit) break;
    selected.push(candidate);
    selectedBytes += candidate.bytes;
  }
  return selected;
}

function withoutCandidates(value) {
  const { candidates: _candidates, ...summary } = value;
  return summary;
}

module.exports = {
  ARTIFACT_FILE_PATTERN,
  createProspectusWorkflowArtifactRetentionService,
  safeArtifactPath,
  takeWithinLimits
};
