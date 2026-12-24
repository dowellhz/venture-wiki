"use strict";

const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Result } = require("../../shared/result.js");
const { readBoundedFile } = require("../../shared/bounded-file-reader.js");
const {
  MATERIAL_ARCHIVE_DEFAULT_LIMITS,
  normalizeMaterialArchiveLimits
} = require("../../shared/resource-limit-contracts.js");
const { describeArchiveBytes, archiveManifestDigest } = require("./material-archive-integrity.js");
const { readMaterialArchiveSnapshot } = require("./material-archive-snapshot.js");
const { validateMaterialArchiveIdentity } = require("./material-archive-identity.js");
const defaultFileSystem = require("node:fs/promises");

function createMaterialArchiveIntegrityUpgrade({
  fileSystem = defaultFileSystem,
  readBytes = readBoundedFile,
  createId = randomUUID,
  limits = MATERIAL_ARCHIVE_DEFAULT_LIMITS
} = {}) {
  const resourceLimits = normalizeMaterialArchiveLimits(limits);

  async function prepare(source = {}) {
    try {
      validateLegacySource(source);
      const archivePath = path.resolve(source.archivePath);
      const original = await readOriginalManifest(archivePath, readBytes, resourceLimits.manifestBytes);
      if (source.archiveContentHash) {
        return Result.fail("材料归档已有摘要状态，不能按旧归档重复升级", {
          code: "MATERIAL_ARCHIVE_UPGRADE_ALREADY_SEALED", retryable: false
        });
      }
      if (original.value.archiveContentHash || original.value.integrity) {
        const resumed = await preparePublishedPlan(source, archivePath, original, { readBytes, limits: resourceLimits });
        return resumed;
      }
      const files = await describeFiles(archivePath, { fileSystem, readBytes, limits: resourceLimits });
      const manifest = buildSealedManifest(source, original.value, files);
      const verified = await readMaterialArchiveSnapshot({
        archivePath,
        manifest,
        limits: resourceLimits,
        readBytes: (filePath, maxBytes) => readPreparedBytes(filePath, maxBytes, archivePath, files)
      });
      if (!verified.ok) return Result.fail(verified.error, {
        code: "MATERIAL_ARCHIVE_UPGRADE_INCOMPLETE", retryable: false
      });
      return Result.ok({ plan: {
        version: 1,
        sourceId: source.id,
        archivePath,
        originalManifestDigest: original.digest,
        archiveContentHash: manifest.archiveContentHash,
        manifest,
        alreadyPublished: false,
        fileCount: files.size,
        totalBytes: [...files.values()].reduce((sum, item) => sum + item.descriptor.bytes, 0)
      } });
    } catch (error) {
      return Result.fail(error, { code: error.code || "MATERIAL_ARCHIVE_UPGRADE_PREPARE_FAILED" });
    }
  }

  async function publish(plan = {}) {
    try {
      validatePlan(plan);
      if (plan.alreadyPublished) {
        const verified = await verifySealedPlan(plan, { readBytes, limits: resourceLimits });
        return verified.ok ? Result.ok({ sourceId: plan.sourceId, archivePath: plan.archivePath,
          archiveContentHash: plan.archiveContentHash, fileCount: plan.fileCount, totalBytes: plan.totalBytes,
          recoveredFromPublishedManifest: true }) : verified;
      }
      const current = await readOriginalManifest(plan.archivePath, readBytes, resourceLimits.manifestBytes);
      if (current.digest !== plan.originalManifestDigest) return conflict("材料归档 manifest 在升级前已变化");
      const identity = validateMaterialArchiveIdentity({
        source: { id: plan.sourceId, archivePath: plan.archivePath },
        manifest: plan.manifest,
        archivePath: plan.archivePath
      });
      if (!identity.ok) return identity;
      const text = `${JSON.stringify(plan.manifest, null, 2)}\n`;
      if (Buffer.byteLength(text) > resourceLimits.manifestBytes) {
        return Result.fail("升级后的材料归档 manifest 超出预算", {
          code: "MATERIAL_ARCHIVE_LIMIT_EXCEEDED", retryable: false
        });
      }
      const temporary = path.join(plan.archivePath, `.pending-integrity-${createId()}.json`);
      try {
        await fileSystem.writeFile(temporary, text, { flag: "wx", flush: true });
        await fileSystem.rename(temporary, path.join(plan.archivePath, "manifest.json"));
      } finally {
        await fileSystem.rm(temporary, { force: true }).catch(() => {});
      }
      const verified = await verifySealedPlan(plan, { readBytes, limits: resourceLimits });
      return verified.ok ? Result.ok({ sourceId: plan.sourceId, archivePath: plan.archivePath,
        archiveContentHash: plan.archiveContentHash, fileCount: plan.fileCount, totalBytes: plan.totalBytes }) : verified;
    } catch (error) {
      return Result.fail(error, { code: error.code || "MATERIAL_ARCHIVE_UPGRADE_PUBLISH_FAILED" });
    }
  }

  return { prepare, publish };
}

async function preparePublishedPlan(source, archivePath, original, { readBytes, limits }) {
  const manifest = original.value;
  const identity = validateMaterialArchiveIdentity({ source, manifest, archivePath });
  if (!identity.ok) return identity;
  const verified = await readMaterialArchiveSnapshot({ archivePath, manifest, readBytes, limits });
  if (!verified.ok) return verified;
  const descriptors = Object.values(manifest.integrity?.files || {});
  return Result.ok({ plan: {
    version: 1,
    sourceId: source.id,
    archivePath,
    originalManifestDigest: original.digest,
    archiveContentHash: manifest.archiveContentHash,
    manifest,
    alreadyPublished: true,
    fileCount: descriptors.length,
    totalBytes: descriptors.reduce((sum, item) => sum + Number(item.bytes || 0), 0)
  } });
}

async function describeFiles(archivePath, { fileSystem, readBytes, limits }) {
  const names = [];
  await walk(archivePath, "", names, fileSystem);
  if (!names.length || names.length > limits.files) throw upgradeLimit("材料归档文件数量超出升级预算");
  const files = new Map();
  let totalBytes = 0;
  for (const name of names.sort()) {
    const bytes = await readBytes(path.join(archivePath, name), limits.fileBytes);
    const descriptor = describeArchiveBytes(bytes);
    totalBytes += descriptor.bytes;
    if (totalBytes > limits.totalBytes) throw upgradeLimit("材料归档总字节超出升级预算");
    files.set(name, { bytes, descriptor });
  }
  return files;
}

async function walk(root, relative, names, fileSystem) {
  const entries = await fileSystem.readdir(path.join(root, relative), { withFileTypes: true });
  for (const entry of entries) {
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.name === "manifest.json" || entry.name.startsWith(".pending-")) continue;
    if (entry.isDirectory()) await walk(root, name, names, fileSystem);
    else if (entry.isFile() && validRelativeName(name)) names.push(name);
    else throw Object.assign(new Error("材料归档包含不支持的文件类型或路径"), {
      code: "MATERIAL_ARCHIVE_UPGRADE_PATH_INVALID"
    });
  }
}

function buildSealedManifest(source, previous, files) {
  const pageCount = [...files.keys()].filter(name => /^public-pages\/page-\d+\.json$/i.test(name)).length;
  const manifest = {
    ...previous,
    archiveFormatVersion: 1,
    sourceId: source.id,
    companyName: previous.companyName || source.companyName || "",
    title: previous.title || source.title || "",
    type: previous.type || source.type || source.sourceType || "",
    publicPageCount: pageCount,
    integrity: { algorithm: "sha256", files: Object.fromEntries(
      [...files].map(([name, item]) => [name, item.descriptor])
    ) }
  };
  return { ...manifest, archiveContentHash: archiveManifestDigest(manifest) };
}

async function verifySealedPlan(plan, { readBytes, limits }) {
  const identity = validateMaterialArchiveIdentity({
    source: { id: plan.sourceId, archivePath: plan.archivePath },
    manifest: plan.manifest,
    archivePath: plan.archivePath
  });
  if (!identity.ok) return identity;
  return readMaterialArchiveSnapshot({ archivePath: plan.archivePath, manifest: plan.manifest, readBytes, limits });
}

async function readPreparedBytes(filePath, maxBytes, archivePath, files) {
  const name = path.relative(archivePath, filePath).split(path.sep).join("/");
  const item = files.get(name);
  if (!item || item.bytes.length > maxBytes) throw upgradeLimit("材料归档文件超出读取预算");
  return item.bytes;
}

async function readOriginalManifest(archivePath, readBytes, maxBytes) {
  try {
    const bytes = await readBytes(path.join(archivePath, "manifest.json"), maxBytes);
    let value;
    try { value = JSON.parse(bytes.toString("utf8")); }
    catch { throw Object.assign(new Error("旧材料归档 manifest 损坏"), { code: "MATERIAL_ARCHIVE_UPGRADE_MANIFEST_INVALID" }); }
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Object.assign(
      new Error("旧材料归档 manifest 无效"), { code: "MATERIAL_ARCHIVE_UPGRADE_MANIFEST_INVALID" });
    return { value, digest: describeArchiveBytes(bytes).sha256 };
  } catch (error) {
    if (error?.code === "ENOENT") return { value: {}, digest: "missing" };
    throw error;
  }
}

function validateLegacySource(source) {
  if (!source?.id || !source.archivePath || source.archiveRevision
    || String(source.archivePath).split(/[\\/]+/).some(part => part.startsWith(".pending-"))) {
    throw Object.assign(new Error("仅可升级已发布且未版本化的材料归档"), {
      code: "MATERIAL_ARCHIVE_UPGRADE_SOURCE_INVALID"
    });
  }
}

function validatePlan(plan) {
  if (plan.version !== 1 || !plan.sourceId || !path.isAbsolute(plan.archivePath || "")
    || !/^[a-f0-9]{64}$/.test(plan.archiveContentHash || "")
    || archiveManifestDigest(plan.manifest || {}) !== plan.archiveContentHash) {
    throw Object.assign(new Error("材料归档升级计划无效"), { code: "MATERIAL_ARCHIVE_UPGRADE_PLAN_INVALID" });
  }
}

function validRelativeName(name) {
  return Boolean(name) && !name.includes("\\") && !name.includes("\0") && !name.startsWith("/")
    && name.split("/").every(part => part && part !== "." && part !== "..");
}
function upgradeLimit(message) { return Object.assign(new Error(message), { code: "MATERIAL_ARCHIVE_LIMIT_EXCEEDED" }); }
function conflict(message) { return Result.fail(message, { code: "MATERIAL_ARCHIVE_UPGRADE_CONFLICT", retryable: true }); }

module.exports = { createMaterialArchiveIntegrityUpgrade };
