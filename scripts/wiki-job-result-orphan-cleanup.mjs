import path from "node:path";
import { readdir, rm, stat } from "node:fs/promises";

export async function readJobResultOrphanPreview(store, options = {}) {
  const orphans = await findOrphanJobResults(store, options);
  return summarizeOrphans(orphans);
}

export async function cleanupJobResultOrphans(store, options = {}) {
  const orphans = await findOrphanJobResults(store, options);
  const deletedResultRefs = [];
  for (const orphan of orphans) {
    await rm(path.dirname(orphan.filePath), { recursive: true, force: true }).then(() => {
      deletedResultRefs.push(orphan.resultRef);
    }).catch(() => {});
  }
  return {
    files: deletedResultRefs.length,
    bytes: String(orphans
      .filter((orphan) => deletedResultRefs.includes(orphan.resultRef))
      .reduce((sum, orphan) => sum + orphan.bytes, 0)),
    deletedResultRefs
  };
}

async function findOrphanJobResults(store, options = {}) {
  const dataDir = String(options.dataDir || "").trim();
  if (!dataDir) return [];
  const rootDir = path.join(dataDir, "objects", "jobs");
  const files = await listResultFiles(rootDir).catch(() => []);
  if (!files.length) return [];
  const referencedRefs = await readReferencedResultRefs(store);
  const cutoffMs = Number(options.nowMs || Date.now()) - Number(options.maxAgeMs || 24 * 60 * 60 * 1000);
  const root = path.resolve(dataDir);
  return files
    .map((file) => ({
      ...file,
      resultRef: path.relative(root, file.filePath).split(path.sep).join("/")
    }))
    .filter((file) => file.mtimeMs < cutoffMs && !referencedRefs.has(file.resultRef));
}

async function readReferencedResultRefs(store) {
  if (typeof store?.readReferencedJobResultRefs !== "function") {
    throw new Error("Referenced job result reader is required");
  }
  return new Set(await store.readReferencedJobResultRefs());
}

async function listResultFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listResultFiles(entryPath));
    } else if (entry.isFile() && entry.name === "result.json") {
      const fileStats = await stat(entryPath);
      files.push({ filePath: entryPath, bytes: fileStats.size, mtimeMs: fileStats.mtimeMs });
    }
  }
  return files;
}

function summarizeOrphans(orphans = []) {
  return {
    files: orphans.length,
    bytes: String(orphans.reduce((sum, orphan) => sum + orphan.bytes, 0))
  };
}
