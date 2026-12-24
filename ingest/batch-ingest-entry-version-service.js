const { createAuditRecorder } = require("../shared/service-decorators.js");

function createBatchIngestEntryVersionService({
  postgresWikiStore = null,
  wikiRepositoryV2 = null,
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function recordBatchEntryVersion(result = {}, item = {}) {
    if (!result.entryId || !canUseEntryVersionBoundary()) return null;
    const actor = item.uploader || "批量导入";
    const reason = result.updatedExisting ? "批量入库更新条目" : "批量入库发布初版";
    const source = "batch_ingest";
    const entry = await readVersionEntry(result.entryId);
    if (!entry) return null;
    const version = await recordVersionAndUpdatePointer({ entry, actor, reason, source });
    if (!version?.ok) {
      await audit.record("entry.version.record_failed", {
        actor,
        entryId: result.entryId,
        reason: version?.error || "批量入库版本记录失败",
        source
      }).catch(() => {});
      return null;
    }
    await audit.record("entry.version.recorded", {
      actor,
      entryId: result.entryId,
      versionId: version.id,
      versionNo: version.versionNo,
      reason,
      source
    }).catch(() => {});
    return version;
  }

  function canUseEntryVersionBoundary() {
    return Boolean(
      postgresWikiStore?.isEnabled?.()
        && (
          (wikiRepositoryV2?.entries?.getById && wikiRepositoryV2?.entries?.recordVersionAndUpdatePointer)
          || (
            postgresWikiStore?.readEntryById
            && (
              postgresWikiStore?.recordEntryVersionAndUpdatePointer
            )
          )
        )
    );
  }

  async function readVersionEntry(entryId) {
    if (wikiRepositoryV2?.entries?.getById) return wikiRepositoryV2.entries.getById(entryId);
    return postgresWikiStore.readEntryById(entryId);
  }

  async function recordVersionAndUpdatePointer(payload) {
    if (wikiRepositoryV2?.entries?.recordVersionAndUpdatePointer) {
      return wikiRepositoryV2.entries.recordVersionAndUpdatePointer(payload);
    }
    if (postgresWikiStore?.recordEntryVersionAndUpdatePointer) {
      return postgresWikiStore.recordEntryVersionAndUpdatePointer(payload);
    }
    return postgresWikiStore.recordEntryVersionAndUpdatePointer(payload);
  }

  return {
    recordBatchEntryVersion
  };
}

module.exports = {
  createBatchIngestEntryVersionService
};
