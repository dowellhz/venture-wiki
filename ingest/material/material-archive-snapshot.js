"use strict";
const path = require("node:path");
const { readBoundedFile } = require("../../shared/bounded-file-reader.js");
const { Result } = require("../../shared/result.js");
const { describeArchiveBytes } = require("./material-archive-integrity.js");
const { MATERIAL_ARCHIVE_DEFAULT_LIMITS: DEFAULT_LIMITS } = require("../../shared/resource-limit-contracts.js");

async function readMaterialArchiveSnapshot({ archivePath, manifest, readBytes = readArchiveBytes, limits = DEFAULT_LIMITS }) {
  const files = manifest.integrity?.files;
  if (manifest.integrity?.algorithm !== "sha256" || !files || typeof files !== "object" || Array.isArray(files)) return failure("归档文件摘要清单无效");
  const entries = Object.entries(files);
  let total = 0;
  if (!entries.length || entries.length > limits.files) return failure("归档文件数量超出预算");
  for (const [name, descriptor] of entries) {
    if (!validName(name) || !Number.isSafeInteger(descriptor?.bytes) || descriptor.bytes < 0
      || descriptor.bytes > limits.fileBytes || !/^[a-f0-9]{64}$/.test(descriptor?.sha256 || "")) return failure("归档文件路径或摘要无效");
    total += descriptor.bytes;
    if (total > limits.totalBytes) return failure("归档字节总量超出预算");
  }
  const pages = entries.map(([name]) => name).filter(name => /^public-pages\/page-\d+\.json$/i.test(name)).sort();
  if (!Object.hasOwn(files, "uploaded.md") || !Object.hasOwn(files, "cleaned.md")
    || pages.length !== manifest.publicPageCount || pages.some(name => !Object.hasOwn(files, name.replace(/\.json$/i, ".md")))) return failure("归档文件清单不完整");
  const texts = Object.create(null);
  try {
    for (const [name, descriptor] of entries) {
      const bytes = await readBytes(path.join(archivePath, name), descriptor.bytes);
      const actual = describeArchiveBytes(bytes);
      if (actual.bytes !== descriptor.bytes || actual.sha256 !== descriptor.sha256) return failure("归档文件内容摘要不匹配");
      if (!name.startsWith("assets/")) texts[name] = bytes.toString("utf8");
    }
    for (const name of pages) {
      const page = JSON.parse(texts[name]);
      if (!page || typeof page !== "object" || Array.isArray(page)) return failure("归档网页 JSON 无效");
    }
  } catch (error) { return failure(error); }
  // Only verified strings escape; subsequent parsing performs no disk reads.
  return Result.ok({ snapshot: Object.freeze({
    readText: name => texts[name] || "",
    pageNames: Object.freeze(pages.map(name => path.basename(name)))
  }) });
}
function validName(name) {
  return name && name !== "manifest.json" && !name.includes("\\") && !name.includes("\0")
    && !name.startsWith("/") && name.split("/").every(part => part && part !== "." && part !== "..");
}
const readArchiveBytes = readBoundedFile;
function failure(error) { return Result.fail(error, { code: "MATERIAL_ARCHIVE_INTEGRITY_FAILED" }); }
module.exports = { readMaterialArchiveSnapshot, readArchiveBytes, DEFAULT_LIMITS };
