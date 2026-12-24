const path = require("node:path");
const { mkdir, readFile, rm, writeFile } = require("node:fs/promises");

function createJobResultStore({ dataDir }) {
  if (!dataDir) throw new Error("dataDir is required");
  const rootDir = path.join(dataDir, "objects", "jobs");

  async function writeResult(jobId, result) {
    const safeId = sanitizeJobId(jobId);
    const dir = path.join(rootDir, safeId);
    await mkdir(dir, { recursive: true });
    const filePath = resultPath(safeId);
    const content = JSON.stringify(result || null, null, 2);
    await writeFile(filePath, content);
    return {
      resultRef: toDataRelativePath(dataDir, filePath),
      resultBytes: Buffer.byteLength(content)
    };
  }

  async function readResult(resultRef) {
    const filePath = resolveDataRelativePath(dataDir, resultRef);
    const content = await readFile(filePath, "utf8");
    return JSON.parse(content);
  }

  async function readResultByJobId(jobId) {
    const filePath = resultPath(sanitizeJobId(jobId));
    try {
      return JSON.parse(await readFile(filePath, "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw error;
    }
  }

  async function deleteResult(resultRef) {
    const filePath = resolveDataRelativePath(dataDir, resultRef);
    await rm(filePath, { force: true });
    await rm(path.dirname(filePath), { recursive: true, force: true }).catch(() => {});
    return { ok: true, resultRef };
  }

  function resultPath(safeId) {
    return path.join(rootDir, safeId, "result.json");
  }

  return { writeResult, readResult, readResultByJobId, deleteResult };
}

function sanitizeJobId(value) {
  const id = String(value || "").trim().replace(/[^a-zA-Z0-9_.-]/g, "_");
  return id || "unknown-job";
}

function toDataRelativePath(dataDir, filePath) {
  return path.relative(dataDir, filePath).split(path.sep).join("/");
}

function resolveDataRelativePath(dataDir, ref) {
  const normalizedRef = String(ref || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const filePath = path.resolve(dataDir, normalizedRef);
  const root = path.resolve(dataDir);
  if (filePath !== root && !filePath.startsWith(`${root}${path.sep}`)) {
    throw new Error("Invalid job result reference");
  }
  return filePath;
}

module.exports = { createJobResultStore };
