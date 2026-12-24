(function initWikiAppUsCompanyBridge(global) {
  function create(deps = {}) {
    const {
      usCompanyModule,
      entryDetailController,
      entryDetailModel = global.WikiEntryDetailModel,
      getState = () => ({}),
      setState = () => {},
      escapeHtml,
      formatAuditTime,
      formatRichText,
      categoryIcon,
      utilityIcon,
      renderBreadcrumb,
      mountInlineEntryEditor = () => {}
    } = deps;

    function renderRadar() {
      return usCompanyModule.renderRadarView({ escapeHtml, formatAuditTime });
    }

    function renderDirectory() {
      const rendered = usCompanyModule.renderDirectoryView({
        escapeHtml,
        formatAuditTime,
        formatRichText,
        categoryIcon,
        utilityIcon,
        renderBreadcrumb,
        renderUsCompanyEntryArticle
      });
      mountInlineEntryEditor();
      hydrateDeferredDetailSections();
      return rendered;
    }

    function renderUsCompanyEntryArticle(entry = {}) {
      const sections = entry.sections && typeof entry.sections === "object" ? entry.sections : {};
      const sectionEntries = typeof entryDetailModel?.getVisibleEntrySections === "function"
        ? entryDetailModel.getVisibleEntrySections({ ...entry, sections })
        : Object.entries(sections);
      return entryDetailController.renderEntryArticle(entry, sectionEntries, { deferHeavySections: true });
    }

    function hydrateDeferredDetailSections() {
      const renderState = usCompanyModule?.viewModel?.getRenderState?.() || {};
      const entry = renderState.selectedCompanyDetail?.entry || null;
      if (!entry?.id || renderState.selectedCompanyLoading || renderState.selectedCompanyError) return;
      entryDetailController.hydrateDeferredEntrySections?.(entry);
    }

    function mergeDetailPayload(payload = {}) {
      const current = getState();
      const sources = Array.isArray(payload.sources) ? payload.sources : [];
      const sourceById = new Map((current.sources || []).map((source) => [source?.id, source]).filter(([id]) => id));
      for (const source of sources) {
        if (source?.id) sourceById.set(source.id, source);
      }
      const companyId = String(payload.company?.id || payload.companyId || "").trim();
      const entry = payload.entry?.id ? {
        ...payload.entry,
        id: payload.entry.id || companyId,
        entryId: payload.entry.entryId || payload.entry.id || companyId,
        companyId: payload.entry.companyId || companyId || payload.entry.id,
        usCompanyNative: true,
        __usCompanyEntryLike: true
      } : null;
      const usCompanyEntries = entry
        ? [entry, ...(current.usCompanyEntries || []).filter((item) => ![item?.id, item?.entryId, item?.companyId].some((id) => String(id || "").trim() === String(entry.id || "").trim() || String(id || "").trim() === String(entry.companyId || "").trim()))]
        : (current.usCompanyEntries || []);
      setState({
        ...current,
        sources: Array.from(sourceById.values()),
        usCompanyEntries
      });
    }

    return {
      closeDetail: () => usCompanyModule.closeCompanyDetail(),
      deleteDetail: (companyId = "") => usCompanyModule.deleteCompanyDetail?.(companyId),
      downloadPdf: (companyId = "") => usCompanyModule.downloadCompanyPdf?.(companyId),
      supplementSources: (companyId = "", urlText = "") => usCompanyModule.supplementCompanySources?.(companyId, urlText),
      hydrateDeferredDetailSections,
      mergeDetailPayload,
      openDetail: (companyId = "", options = {}) => usCompanyModule.openCompanyDetail(companyId, options),
      renderDirectory,
      renderRadar,
      renderUsCompanyEntryArticle,
      setDirectoryCategory: (category = "") => usCompanyModule.setDirectoryCategory(category),
      setDirectoryFilter: (filter = "all") => usCompanyModule.setDirectoryFilter(filter),
      setDirectoryLayout: (layout = "list") => usCompanyModule.setDirectoryLayout(layout),
      setDirectoryPage: (page = 1) => usCompanyModule.setDirectoryPage(page),
      setDirectorySearch: (query = "") => usCompanyModule.setDirectorySearch(query),
      setRadarFilter: (filter = "all") => usCompanyModule.setRadarFilter(filter),
      setRadarSearch: (query = "") => usCompanyModule.setRadarSearch(query)
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppUsCompanyBridge = api;
})(typeof window !== "undefined" ? window : globalThis);
