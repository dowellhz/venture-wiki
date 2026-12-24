function createBatchIngestVectorCleanupService({
  vectorStore = null,
  postgresWikiStore = null,
  wikiRepositoryV2 = null
} = {}) {
  async function cleanupDiscardedItemVectors(item = {}) {
    if (!vectorStore?.isEnabled?.()) return { skipped: true, reason: "postgres-disabled" };
    const sourceIds = collectDiscardedItemSourceIds(item);
    const results = {};
    if (sourceIds.length && vectorStore.deleteBySourceIdsIfUnreferenced) {
      results.bySourceIds = await vectorStore.deleteBySourceIdsIfUnreferenced(sourceIds);
    }
    if (vectorStore.deleteUnlinkedCompanySources) {
      const linkedSourceIds = await readLinkedSourceIdsForCleanup();
      if (Array.isArray(linkedSourceIds)) {
        results.unlinkedCompanySources = await vectorStore.deleteUnlinkedCompanySources(item.companyName || item.payload?.companyName, linkedSourceIds);
      }
    }
    if (!Object.keys(results).length) return { skipped: true, reason: "delete-api-unavailable" };
    return results;
  }

  async function readLinkedSourceIdsForCleanup() {
    if (postgresWikiStore?.isEnabled?.() && wikiRepositoryV2?.sources?.listLinkedIds) {
      return wikiRepositoryV2.sources.listLinkedIds();
    }
    if (postgresWikiStore?.readSourceIdsLinkedToEntriesOrDrafts) {
      return postgresWikiStore.readSourceIdsLinkedToEntriesOrDrafts();
    }
    return null;
  }

  return {
    cleanupDiscardedItemVectors
  };
}

function collectDiscardedItemSourceIds(item = {}) {
  const ids = [
    item.result?.sourceId,
    ...(Array.isArray(item.result?.sourceIds) ? item.result.sourceIds : []),
    item.payload?.sourceId,
    ...(Array.isArray(item.payload?.sourceIds) ? item.payload.sourceIds : []),
    ...(Array.isArray(item.payload?.materials) ? item.payload.materials.map((material) => material?.sourceId) : []),
    ...(Array.isArray(item.progressEvents) ? item.progressEvents.map((event) => event?.sourceId) : [])
  ];
  return Array.from(new Set(ids.map((id) => String(id || "").trim()).filter(Boolean)));
}

function collectLinkedSourceIds(state = {}) {
  const ids = [];
  for (const entry of state?.entries || []) ids.push(...(entry?.sourceIds || []));
  for (const draft of state?.drafts || []) ids.push(...(draft?.sourceIds || []));
  return Array.from(new Set(ids.map((id) => String(id || "").trim()).filter(Boolean)));
}

module.exports = {
  createBatchIngestVectorCleanupService,
  collectDiscardedItemSourceIds,
  collectLinkedSourceIds
};
