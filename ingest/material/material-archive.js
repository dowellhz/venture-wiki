const { createPreparedArchivePublisher } = require("./material-archive-publication.js");
const { archiveSourceReceipt, verifyPublishedMaterialArchive } = require("./material-archive-recovery.js");
const {
  MATERIAL_ARCHIVE_DEFAULT_LIMITS,
  normalizeMaterialArchiveLimits
} = require("../../shared/resource-limit-contracts.js");
const { describeArchiveBytes, archiveManifestDigest } = require("./material-archive-integrity.js");
const { mkdir, rm, writeFile, rename, lstat } = require("node:fs/promises");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { isUsefulCleanedDocument } = require("./material-document.js");

function createMaterialArchive({ rootDir, fileSystem = { mkdir, rm, writeFile, rename, lstat }, createRevision = randomUUID, limits = MATERIAL_ARCHIVE_DEFAULT_LIMITS }) {
  const resourceLimits = normalizeMaterialArchiveLimits(limits);
  async function archiveMaterial({ source, material, companyName, cleanedText, beforePublish }) {
    const dateKey = formatDateKey(new Date());
    const companyDir = sanitizePathSegment(companyName || source.title || "未命名企业");
    const revision = createRevision();
    if (!/^[a-zA-Z0-9-]{1,80}$/.test(revision)) throw new Error("Invalid archive revision");
    const sourceDir = `${sanitizePathSegment(source.id || "source")}--${revision}`;
    const parentDir = path.join(rootDir, companyDir, dateKey);
    const publishedDir = path.join(parentDir, sourceDir);
    const archiveDir = path.join(parentDir, `.pending-${sourceDir}`);
    await fileSystem.mkdir(parentDir, { recursive: true });
    await fileSystem.mkdir(archiveDir);
    const pageDir = path.join(archiveDir, "public-pages");
    const assetDir = path.join(archiveDir, "assets");
    const files = Object.create(null);
    let totalBytes = 0, fileCount = 0;
    async function recordFile(filePath, bytes) {
      const name = path.relative(archiveDir, filePath).split(path.sep).join("/");
      const descriptor = describeArchiveBytes(bytes);
      const nextTotal = totalBytes - (files[name]?.bytes || 0) + descriptor.bytes;
      const nextCount = fileCount + (Object.hasOwn(files, name) ? 0 : 1);
      if (descriptor.bytes > resourceLimits.fileBytes || nextTotal > resourceLimits.totalBytes || nextCount > resourceLimits.files) {
        throw Object.assign(new Error("归档文件写入超出预算"), { code: "MATERIAL_ARCHIVE_LIMIT_EXCEEDED" });
      }
      await fileSystem.writeFile(filePath, bytes);
      files[name] = descriptor; totalBytes = nextTotal; fileCount = nextCount;
    }

    await fileSystem.mkdir(pageDir, { recursive: true });
    const archivedAssets = await archiveAssets(material.assets || [], {
      archiveDir,
      assetDir,
      companyDir,
      dateKey,
      sourceDir,
      fileSystem: { ...fileSystem, writeFile: recordFile }
    });

    const publicPages = Array.isArray(material.publicPages) ? material.publicPages : [];
    const manifest = {
      archiveFormatVersion: 2,
      archiveRevision: revision,
      sourceId: source.id,
      companyName,
      title: source.title,
      type: source.type,
      uploader: source.uploader,
      channel: source.channel,
      createdAt: source.createdAt,
      fileVersion: source.fileVersion,
      path: source.path,
      originalPath: source.originalPath || "",
      sourcePriority: source.sourcePriority || material.sourcePriority || "",
      publicPageCount: publicPages.length,
      sourceIdentityDecisions: material.sourceIdentityDecisions || source.sourceIdentityDecisions || [],
      rejectedSourceAttempts: material.rejectedSourceAttempts || source.rejectedSourceAttempts || [],
      withheldSourceAttempts: material.withheldSourceAttempts || source.withheldSourceAttempts || [],
      rag: source.rag || material.rag || { enabled: false },
      assetCount: archivedAssets.length
    };

    const uploadedMarkdown = normalizeArchiveText(rewriteAssetReferences(material.text || "", archivedAssets));
    const cleanedMarkdown = normalizeArchiveText(isUsefulCleanedDocument(cleanedText || "", {
      title: source.title,
      companyName,
      uploaded: material.text || ""
    }) ? cleanedText : uploadedMarkdown);
    await recordFile(path.join(archiveDir, "uploaded.txt"), uploadedMarkdown);
    await recordFile(path.join(archiveDir, "uploaded.md"), uploadedMarkdown);
    await recordFile(path.join(archiveDir, "cleaned.txt"), cleanedMarkdown);
    await recordFile(path.join(archiveDir, "cleaned.md"), cleanedMarkdown);

    for (const [index, page] of publicPages.entries()) {
      const prefix = `page-${String(index + 1).padStart(2, "0")}`;
      await recordFile(path.join(pageDir, `${prefix}.json`), `${JSON.stringify(page, null, 2)}\n`);
      const pageMarkdown = normalizeArchiveText([
        page.title ? `# ${page.title}` : "# 未命名网页",
        page.url ? `- URL: ${page.url}` : "",
        page.query ? `- Query: ${page.query}` : "",
        page.intent ? `- Intent: ${page.intent}` : "",
        page.extractionEngine ? `- Extractor: ${page.extractionEngine}` : "",
        page.extractionQuality ? `- Extraction quality: ${page.extractionQuality}` : "",
        page.rawMarkdown ? `\n${page.rawMarkdown}` : "",
        !page.rawMarkdown && page.rawText ? `\n${page.rawText}` : "",
        !page.rawText && page.searchSummary ? `\nSearch summary:\n${page.searchSummary}` : "",
        !page.rawText && page.searchSnippet ? `\nSearch snippet:\n${page.searchSnippet}` : ""
      ].filter(Boolean).join("\n"));
      await recordFile(path.join(pageDir, `${prefix}.txt`), pageMarkdown);
      await recordFile(path.join(pageDir, `${prefix}.md`), pageMarkdown);
    }

    const indexedManifest = { ...manifest, integrity: { algorithm: "sha256", files } };
    const sealedManifest = { ...indexedManifest, archiveContentHash: archiveManifestDigest(indexedManifest) };
    const manifestText = `${JSON.stringify(sealedManifest, null, 2)}\n`;
    if (Buffer.byteLength(manifestText) > resourceLimits.manifestBytes) {
      throw Object.assign(new Error("归档 manifest 超出预算"), { code: "MATERIAL_ARCHIVE_LIMIT_EXCEEDED" });
    }
    await fileSystem.writeFile(path.join(archiveDir, "manifest.json"), manifestText);
    if (beforePublish) await beforePublish({ version: 1, pendingPath: archiveDir, source: archiveSourceReceipt({
      ...source, archivePath: publishedDir, archiveRevision: revision,
      archiveContentHash: sealedManifest.archiveContentHash, assets: archivedAssets
    }) });
    await fileSystem.rename(archiveDir, publishedDir);
    source.assets = archivedAssets;
    source.archiveRevision = revision;
    source.archiveContentHash = sealedManifest.archiveContentHash;
    return publishedDir;
  }

  async function resetArchive() {
    await fileSystem.rm(rootDir, { recursive: true, force: true });
    await fileSystem.mkdir(rootDir, { recursive: true });
  }

  const publishPreparedArchive = createPreparedArchivePublisher({ rootDir, fileSystem, verify: input => verifyPublishedMaterialArchive({ ...input, limits: resourceLimits }) });
  return { archiveMaterial, resetArchive, publishPreparedArchive, verifyArchive: source => verifyPublishedMaterialArchive({ source, limits: resourceLimits }) };
}

async function archiveAssets(assets, { assetDir, companyDir, dateKey, sourceDir, fileSystem }) {
  const archived = [];
  for (const asset of Array.isArray(assets) ? assets : []) {
    const relativeAssetPath = sanitizeAssetPath(asset.path || asset.filename || "");
    const dataBase64 = String(asset.dataBase64 || "");
    if (!relativeAssetPath || !dataBase64) continue;
    const buffer = Buffer.from(dataBase64, "base64");
    if (!buffer.length || buffer.length > 10 * 1024 * 1024) continue;
    const filePath = path.join(assetDir, relativeAssetPath.replace(/^assets[\\/]/, ""));
    await fileSystem.mkdir(path.dirname(filePath), { recursive: true });
    await fileSystem.writeFile(filePath, buffer);
    const archivePath = `assets/${relativeAssetPath.replace(/^assets[\\/]/, "")}`;
    const urlPath = `/data/materials/${[
      companyDir,
      dateKey,
      sourceDir,
      ...archivePath.split("/")
    ].map(encodeURIComponent).join("/")}`;
    archived.push({
      originalPath: String(asset.path || asset.filename || ""),
      archivePath,
      url: urlPath,
      filename: path.basename(archivePath),
      mime: asset.mime || mimeTypeForAsset(archivePath),
      size: buffer.length,
      caption: String(asset.caption || "").trim(),
      page: Number(asset.page || 0) || null,
      figureId: String(asset.figureId || "").trim()
    });
  }
  return archived;
}

function rewriteAssetReferences(text, assets) {
  let rewritten = String(text || "");
  for (const asset of assets) {
    const original = String(asset.originalPath || "").replace(/\\/g, "/");
    const candidates = Array.from(new Set([
      original,
      original.replace(/^assets\//, ""),
      `./${original}`,
      asset.archivePath
    ].filter(Boolean)));
    for (const candidate of candidates) {
      rewritten = rewritten.split(`](${candidate})`).join(`](${asset.url})`);
    }
  }
  return rewritten;
}

function sanitizeAssetPath(value) {
  const normalized = String(value || "")
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part && part !== "." && part !== "..")
    .map((part) => part.replace(/[\/\\:*?"<>|]/g, "_"))
    .join("/")
    .slice(0, 220);
  return normalized || "";
}

function formatDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

function sanitizePathSegment(value) {
  const normalized = String(value || "")
    .trim()
    .replace(/[\/\\:*?"<>|]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 80);
  return normalized || "未命名";
}

function normalizeArchiveText(value) {
  const text = String(value || "").replace(/\r\n?/g, "\n").trim();
  return text ? `${text}\n` : "";
}

function mimeTypeForAsset(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".gif") return "image/gif";
  if (ext === ".webp") return "image/webp";
  if (ext === ".svg") return "image/svg+xml";
  return "image/png";
}

module.exports = {
  createMaterialArchive,
  _test: {
    formatDateKey,
    mimeTypeForAsset,
    normalizeArchiveText,
    rewriteAssetReferences,
    sanitizeAssetPath,
    sanitizePathSegment
  }
};
