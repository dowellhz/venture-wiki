(function initWikiEntryVersionSupport(global) {
  const emptyEntryVersionState = (entryId = "") => ({
    entryId, open: false, pending: false, versions: [], total: 0, hasMore: false,
    selected: null, compare: null, error: "", maintenanceEvents: [], maintenanceError: ""
  });
  const emptyEntryFieldVersionState = () => ({
    entryId: "", fieldKey: "", field: null, open: false, pending: false,
    versions: [], total: 0, hasMore: false, selected: null, error: ""
  });
  function createIdentity({ getState, getVersionStates, pageSize }) {
    const state = () => {
      const value = typeof getState === "function" ? getState() : {};
      return value && typeof value === "object" ? value : {};
    };
    const entryMatchesId = (entry = {}, entryId = "") => {
      const id = String(entryId || "").trim();
      return Boolean(id) && [entry.id, entry.entryId, entry.companyId].some((value) => String(value || "").trim() === id);
    };
    const isLikelyUsCompanyId = (entryId = "") => /^us_company(?:_|$)/.test(String(entryId || "").trim());
    function isUsCompanyEntryId(entryId = "") {
      const id = String(entryId || "").trim();
      return Boolean(id) && (isLikelyUsCompanyId(id) || (state().usCompanyEntries || []).some((entry) => entryMatchesId(entry, id)));
    }
    function isUsCompanyVersionId(versionId = "") {
      const id = String(versionId || "").trim();
      if (!id) return false;
      const { entryVersions, fieldVersions } = getVersionStates();
      return [...(entryVersions || []), ...(fieldVersions || [])]
        .some((version) => String(version?.id || "") === id && version.companyId);
    }
    function entryVersionsUrl(entryId = "", offset = 0) {
      const us = isUsCompanyEntryId(entryId);
      return `${us ? "/api/us-company/versions" : "/api/entries/versions"}?${us ? "companyId" : "entryId"}=${encodeURIComponent(entryId)}&limit=${pageSize}&offset=${offset}`;
    }
    const entryVersionUrl = (versionId = "") => `${isUsCompanyVersionId(versionId) ? "/api/us-company/version" : "/api/entries/version"}?versionId=${encodeURIComponent(versionId)}`;
    const entryVersionCompareUrl = (versionId = "") => `${isUsCompanyVersionId(versionId) ? "/api/us-company/versions/compare" : "/api/entries/versions/compare"}?versionId=${encodeURIComponent(versionId)}`;
    return { isUsCompanyEntryId, entryVersionsUrl, entryVersionUrl, entryVersionCompareUrl };
  }
  function selectPublishedEntryRoute(appViewModel, setSelectedEntryId, entryId) {
    if (typeof appViewModel?.selectPublishedEntryRoute === "function") appViewModel.selectPublishedEntryRoute(entryId);
    else setSelectedEntryId(entryId);
  }
  function createPanelView(factory, deps, isUsCompanyEntryId) {
    return factory.create({
      escapeHtml: deps.escapeHtml, formatDisplayTimestamp: deps.formatDisplayTimestamp,
      formatRichText: deps.formatRichText, stripDisplaySourceMarkers: deps.stripDisplaySourceMarkers,
      formatEntrySection: deps.formatEntrySection, isCurrentUserAdmin: deps.isCurrentUserAdmin,
      isUsCompanyEntryId
    });
  }
  const api = { emptyEntryVersionState, emptyEntryFieldVersionState, createIdentity, selectPublishedEntryRoute, createPanelView };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryVersionSupport = api;
})(typeof window !== "undefined" ? window : globalThis);
