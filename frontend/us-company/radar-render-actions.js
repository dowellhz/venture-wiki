(function initWikiUsCompanyRadarRenderActions(global) {
  function createUsCompanyRadarRenderActions({
    $,
    apiBase,
    directoryHydration,
    getCurrentView,
    isCurrentUserAdmin = () => false,
    hydrateUsCompanyRadarStatus,
    usCompanyRadarViewModel
  }) {
    function renderUsCompanyRadarView({ escapeHtml, formatAuditTime } = {}) {
      const renderState = usCompanyRadarViewModel.getRenderState();
      global.WikiUsCompanyRadarView?.renderUsCompanyRadarView({
        $,
        status: renderState.status,
        actionResult: renderState.actionResult,
        radarFilter: renderState.radarFilter,
        radarSearch: renderState.radarSearch,
        escapeHtml,
        formatAuditTime
      });
      if (usCompanyRadarViewModel.shouldHydrate({ currentView: getCurrentView(), apiBase })) {
        hydrateUsCompanyRadarStatus();
      }
    }

    function renderUsCompanyDirectoryView({ escapeHtml, formatAuditTime, formatRichText, categoryIcon, utilityIcon, renderBreadcrumb, renderUsCompanyEntryArticle } = {}) {
      const renderState = usCompanyRadarViewModel.getRenderState();
      global.WikiUsCompanyRadarView?.renderUsCompanyDirectoryView({
        $,
        status: renderState.status,
        directoryStatus: renderState.directoryStatus,
        directoryActivity: renderState.directoryActivity,
        directoryFilter: renderState.directoryFilter,
        directoryLayout: renderState.directoryLayout,
        directoryCategory: renderState.directoryCategory,
        directoryPage: renderState.directoryPage,
        directorySearch: renderState.directorySearch,
        selectedCompanyDetail: renderState.selectedCompanyDetail,
        selectedCompanyLoading: renderState.selectedCompanyLoading,
        selectedCompanyLoadingTitle: renderState.selectedCompanyLoadingTitle,
        selectedCompanyError: renderState.selectedCompanyError,
        showSettings: isCurrentUserAdmin(),
        escapeHtml,
        formatAuditTime,
        formatRichText,
        categoryIcon,
        utilityIcon,
        renderBreadcrumb,
        renderUsCompanyEntryArticle
      });
      directoryHydration.hydrateIfNeeded(renderState);
    }

    return { renderUsCompanyDirectoryView, renderUsCompanyRadarView };
  }

  const api = { createUsCompanyRadarRenderActions };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyRadarRenderActions = api;
})(typeof window !== "undefined" ? window : globalThis);
