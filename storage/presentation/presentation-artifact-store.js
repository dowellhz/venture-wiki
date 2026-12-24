"use strict";

const path = require("node:path");
const crypto = require("node:crypto");
const defaultFs = require("node:fs/promises");

function createPresentationArtifactStore({
  dataDir,
  fs = defaultFs,
  randomId = () => crypto.randomUUID()
} = {}) {
  const rootDir = path.join(String(dataDir || "data"), "objects", "presentations");

  async function writePlan({ artifactId, plan }) {
    const id = safeArtifactId(artifactId);
    if (!id) throw new TypeError("presentation artifactId required");
    const artifactDir = path.join(rootDir, id);
    const planPath = path.join(artifactDir, "plan.json");
    await fs.mkdir(artifactDir, { recursive: true });
    await atomicWrite(planPath, Buffer.from(`${JSON.stringify(plan || {}, null, 2)}\n`, "utf8"));
    return { planPath: toRelative(planPath) };
  }

  async function writeArtifact({ artifactId, plan, buffer }) {
    const id = safeArtifactId(artifactId);
    if (!id) throw new TypeError("presentation artifactId required");
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new TypeError("presentation buffer required");
    const artifactDir = path.join(rootDir, id);
    const pptxPath = path.join(artifactDir, "presentation.pptx");
    const storedPlan = await writePlan({ artifactId: id, plan });
    await atomicWrite(pptxPath, buffer);
    return {
      ...storedPlan,
      pptxPath: toRelative(pptxPath),
      fileSha256: crypto.createHash("sha256").update(buffer).digest("hex"),
      byteSize: buffer.length
    };
  }

  async function readPptx(pptxPath) {
    const absolutePath = resolveStoredPath(pptxPath);
    if (!absolutePath) return null;
    try {
      return await fs.readFile(absolutePath);
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw error;
    }
  }

  async function readPlan(planPath) {
    const absolutePath = resolveStoredPath(planPath);
    if (!absolutePath) return null;
    try {
      return JSON.parse(await fs.readFile(absolutePath, "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw error;
    }
  }

  async function atomicWrite(targetPath, content) {
    const temporaryPath = `${targetPath}.${safeArtifactId(randomId())}.tmp`;
    await fs.writeFile(temporaryPath, content);
    await fs.rename(temporaryPath, targetPath);
  }

  function resolveStoredPath(storedPath) {
    const value = String(storedPath || "").trim();
    if (!value) return "";
    const resolved = path.resolve(String(dataDir || "data"), value);
    const allowedRoot = `${path.resolve(rootDir)}${path.sep}`;
    if (!resolved.startsWith(allowedRoot)) throw new Error("invalid presentation artifact path");
    return resolved;
  }

  function toRelative(absolutePath) {
    return path.relative(String(dataDir || "data"), absolutePath);
  }

  return { readPlan, readPptx, writeArtifact, writePlan };
}

function safeArtifactId(value) {
  return String(value || "").trim().replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
}

module.exports = {
  createPresentationArtifactStore,
  safeArtifactId
};
