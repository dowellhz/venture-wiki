function createEntryPdfBundleReader({ postgresWikiStore } = {}) {
  async function readEntryPdfBundle(entryId) {
    if (!postgresWikiStore?.readEntryById) return { entry: null, state: { entries: [], sources: [] }, unavailable: true };
    const id = String(entryId || "").trim();
    if (!id) return { entry: null, state: { entries: [], sources: [] } };
    const entry = await postgresWikiStore.readEntryById(id);
    if (!entry) return { entry: null, state: { entries: [], sources: [] } };
    const [sources, companyEntries] = await Promise.all([
      postgresWikiStore.readSourcesByIds?.(entry.sourceIds || []) || [],
      postgresWikiStore.readCompanyEntryRefs?.() || []
    ]);
    const entries = [
      ...(companyEntries || []).filter((item) => item?.id !== entry.id),
      entry
    ];
    return {
      entry,
      state: {
        entries,
        sources: sources || []
      }
    };
  }

  return { readEntryPdfBundle };
}

module.exports = {
  createEntryPdfBundleReader
};
