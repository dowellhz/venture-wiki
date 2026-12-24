"use strict";

const { Result } = require("../shared/result.js");
const {
  buildEntryVersionSnapshot,
  summarizeEntryVersionDiff
} = require("./entry-version-service.js");

function createEntryVersionQueryService({ store } = {}) {
  async function listEntryVersions(entryId, options = {}) {
    if (!store?.listEntryVersions) return Result.fail("版本存储未启用", { versions: [] });
    return { ok: true, ...(await store.listEntryVersions(entryId, options)) };
  }

  async function getEntryVersion(versionId) {
    if (!store?.getEntryVersion) return Result.fail("版本存储未启用");
    const version = await store.getEntryVersion(versionId);
    return version ? { ok: true, version } : Result.fail("Version not found");
  }

  async function compareEntryVersion(versionId) {
    if (!store?.getEntryVersion) return Result.fail("版本存储未启用");
    const version = await store.getEntryVersion(versionId);
    if (!version) return Result.fail("Version not found");
    if (!store?.readEntryById) return Result.fail("Entry repository not enabled");
    const entry = await store.readEntryById(version.entryId);
    if (!entry) return Result.fail("Entry not found");
    const diff = summarizeEntryVersionDiff(
      version.snapshot,
      buildEntryVersionSnapshot(entry)
    );
    return {
      ok: true,
      versionId: version.id,
      entryId: version.entryId,
      versionNo: version.versionNo,
      currentVersionId: entry.currentVersionId || "",
      currentVersionNo: entry.currentVersionNo || "",
      diff: {
        ...diff,
        previousVersionNo: version.versionNo,
        comparedTo: "current"
      }
    };
  }

  return Object.freeze({ compareEntryVersion, getEntryVersion, listEntryVersions });
}

module.exports = { createEntryVersionQueryService };
