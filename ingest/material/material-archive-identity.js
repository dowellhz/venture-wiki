"use strict";
const { archiveManifestDigest } = require("./material-archive-integrity.js");
const { Result } = require("../../shared/result.js");

function validateMaterialArchiveIdentity({ source = {}, manifest = {}, archivePath = "" }) {
  const segments = String(archivePath).split(/[\\/]+/).filter(Boolean);
  if (segments.some(segment => segment.startsWith(".pending-"))) return invalid("归档尚未发布");
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return invalid("归档 manifest 不是有效对象");
  if (source.archiveContentHash || manifest.archiveContentHash || manifest.integrity) {
    if (!/^[a-f0-9]{64}$/.test(manifest.archiveContentHash || "")
      || source.archiveContentHash && manifest.archiveContentHash !== source.archiveContentHash
      || archiveManifestDigest(manifest) !== manifest.archiveContentHash) return invalid("归档 manifest 内容摘要不匹配");
  }
  const format = manifest.archiveFormatVersion;
  if (format !== undefined && format !== 1 && format !== 2) return invalid("未知归档格式版本");
  if (format !== 2) {
    if (source.archiveRevision) return invalid("来源已有归档版本，但 manifest 未确认该版本");
    if (manifest.sourceId && manifest.sourceId !== source.id) return invalid("归档来源不匹配");
    return Result.ok({ versioned: false });
  }
  const revision = manifest.archiveRevision;
  if (typeof revision !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(revision)
    || source.archiveRevision !== revision || !source.id || manifest.sourceId !== source.id
    || !segments.at(-1)?.endsWith(`--${revision}`)) return invalid("归档来源、版本或发布目录不匹配");
  if (!Number.isSafeInteger(manifest.publicPageCount) || manifest.publicPageCount < 0) return invalid("归档网页数量无效");
  return Result.ok({ versioned: true });
}
function invalid(error) { return Result.fail(error, { code: "MATERIAL_ARCHIVE_IDENTITY_INVALID" }); }
module.exports = { validateMaterialArchiveIdentity };
