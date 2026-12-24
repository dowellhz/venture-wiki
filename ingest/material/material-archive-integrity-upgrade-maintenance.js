"use strict";

const { Result } = require("../../shared/result.js");

function createMaterialArchiveIntegrityUpgradeMaintenance({ repository, upgrader, now = Date.now } = {}) {
  if (typeof repository?.readLegacyMaterialArchives !== "function"
    || typeof repository?.bindMaterialArchiveIntegrity !== "function"
    || typeof upgrader?.prepare !== "function" || typeof upgrader?.publish !== "function") {
    throw new TypeError("material archive upgrade dependencies are required");
  }

  async function run({ execute = false, afterId = "", limit = 100,
    maxBytes = 256 * 1024 * 1024, maxDurationMs = 5 * 60 * 1000 } = {}) {
    validateBudget(maxBytes, maxDurationMs);
    const selected = await repository.readLegacyMaterialArchives({ afterId, limit });
    if (!selected?.ok) return selected || Result.fail("旧材料归档读取未确认");
    const items = [];
    const startedAt = now();
    let consumedBytes = 0;
    let nextAfterId = afterId;
    let stopReason = "";
    for (const source of selected.sources || []) {
      if (now() - startedAt >= maxDurationMs) { stopReason = "duration"; break; }
      const prepared = await upgrader.prepare(source);
      if (!prepared?.ok) {
        items.push(failureItem(source, prepared));
        nextAfterId = source.id;
        continue;
      }
      if (consumedBytes + prepared.plan.totalBytes > maxBytes) { stopReason = "bytes"; break; }
      consumedBytes += prepared.plan.totalBytes;
      if (!execute) {
        items.push(successItem(source, prepared.plan, { status: "planned" }));
        nextAfterId = source.id;
        continue;
      }
      const published = await upgrader.publish(prepared.plan);
      if (!published?.ok) {
        items.push(failureItem(source, published, { publicationConfirmed: false }));
        nextAfterId = source.id;
        continue;
      }
      const bound = await repository.bindMaterialArchiveIntegrity({
        source, archiveContentHash: prepared.plan.archiveContentHash
      });
      if (!bound?.ok) {
        items.push(failureItem(source, bound, { contentPublished: true,
          archiveContentHash: prepared.plan.archiveContentHash }));
        nextAfterId = source.id;
        continue;
      }
      items.push(successItem(source, prepared.plan, { status: "upgraded", contentPublished: true,
        recoveredFromPublishedManifest: published.recoveredFromPublishedManifest === true }));
      nextAfterId = source.id;
    }
    return Result.ok({
      mode: execute ? "execute" : "dry-run",
      checked: items.length,
      planned: items.filter(item => item.status === "planned").length,
      upgraded: items.filter(item => item.status === "upgraded").length,
      blocked: items.filter(item => item.status === "blocked").length,
      files: items.reduce((sum, item) => sum + Number(item.fileCount || 0), 0),
      bytes: items.reduce((sum, item) => sum + Number(item.totalBytes || 0), 0),
      maxBytes,
      maxDurationMs,
      limitReached: Boolean(stopReason),
      stopReason,
      nextAfterId,
      hasMore: Boolean(stopReason) || selected.hasMore === true,
      items
    });
  }

  return { run };
}

function validateBudget(maxBytes, maxDurationMs) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 1024 * 1024 * 1024
    || !Number.isSafeInteger(maxDurationMs) || maxDurationMs < 1000 || maxDurationMs > 60 * 60 * 1000) {
    throw Object.assign(new Error("材料归档升级资源预算无效"), {
      code: "MATERIAL_ARCHIVE_UPGRADE_BUDGET_INVALID"
    });
  }
}

function successItem(source, plan, extra) {
  return { sourceId: source.id, archivePath: source.archivePath,
    archiveContentHash: plan.archiveContentHash, fileCount: plan.fileCount,
    totalBytes: plan.totalBytes, alreadyPublished: plan.alreadyPublished === true, ...extra };
}
function failureItem(source, result, extra = {}) {
  return { sourceId: source.id, archivePath: source.archivePath, status: "blocked",
    code: result?.code || "MATERIAL_ARCHIVE_UPGRADE_UNCONFIRMED",
    error: result?.error || "材料归档升级未确认", ...extra };
}

module.exports = { createMaterialArchiveIntegrityUpgradeMaintenance };
