(function initWikiEntryVersionController(global) {
  const entryVersionPanelViewFactory = typeof require === "function"
    ? require("./entry-version-panel-view.js")
    : global.WikiEntryVersionPanelView;
  const support = typeof require === "function" ? require("./entry-version-support.js") : global.WikiEntryVersionSupport;
  const { emptyEntryVersionState, emptyEntryFieldVersionState, selectPublishedEntryRoute } = support;

  function create(deps) {
    const {
      apiClient,
      renderEntryDetail,
      getCurrentUsername,
      getState,
      setState,
      getSelectedEntryId,
      setSelectedEntryId,
      appViewModel = {},
      pageSize = 20
    } = deps;

    let entryVersionState = emptyEntryVersionState();
    let entryFieldVersionState = emptyEntryFieldVersionState();
    const { isUsCompanyEntryId, entryVersionsUrl, entryVersionUrl, entryVersionCompareUrl } =
      support.createIdentity({
        getState, pageSize,
        getVersionStates: () => ({ entryVersions: entryVersionState.versions, fieldVersions: entryFieldVersionState.versions })
      });
    const entryVersionPanelView = support.createPanelView(entryVersionPanelViewFactory, deps, isUsCompanyEntryId);

    async function toggleEntryVersions(entryId) {
      if (entryVersionState.open && entryVersionState.entryId === entryId) {
        entryVersionState = emptyEntryVersionState();
        renderEntryDetail();
        return;
      }
      entryVersionState = { ...emptyEntryVersionState(entryId), open: true, pending: true };
      renderEntryDetail();
      try {
        const maintenanceRequest = isUsCompanyEntryId(entryId)
          ? Promise.resolve({ ok: true, events: [] })
          : apiClient.requestJson(`/api/maintenance/evidence?entryId=${encodeURIComponent(entryId)}&limit=50`)
            .catch((error) => ({ ok: false, error: error.message, events: [] }));
        const [payload, maintenance] = await Promise.all([
          apiClient.requestJson(entryVersionsUrl(entryId, 0)),
          maintenanceRequest
        ]);
        entryVersionState = {
          entryId,
          open: true,
          pending: false,
          versions: payload.versions || [],
          total: Number(payload.total || 0),
          hasMore: Boolean(payload.hasMore),
          selected: null,
          compare: null,
          error: payload.ok === false ? payload.error || "读取版本失败" : "",
          maintenanceEvents: maintenance.events || [],
          maintenanceError: maintenance.ok === false ? maintenance.error || "读取维护证据失败" : ""
        };
      } catch (error) {
        entryVersionState = { ...emptyEntryVersionState(entryId), open: true, error: error.message };
      }
      renderEntryDetail();
    }

    async function loadMoreEntryVersions(entryId) {
      if (!entryId || entryVersionState.pending || entryVersionState.entryId !== entryId) return;
      entryVersionState = { ...entryVersionState, pending: true, error: "" };
      renderEntryDetail();
      try {
        const offset = (entryVersionState.versions || []).length;
        const payload = await apiClient.requestJson(entryVersionsUrl(entryId, offset));
        const incoming = payload.versions || [];
        entryVersionState = {
          ...entryVersionState,
          pending: false,
          versions: [...(entryVersionState.versions || []), ...incoming],
          total: Number(payload.total || entryVersionState.total || 0),
          hasMore: Boolean(payload.hasMore),
          error: payload.ok === false ? payload.error || "读取版本失败" : ""
        };
      } catch (error) {
        entryVersionState = { ...entryVersionState, pending: false, error: error.message };
      }
      renderEntryDetail();
    }

    async function viewEntryVersion(versionId) {
      if (!versionId) return;
      entryVersionState = { ...entryVersionState, pending: true, error: "" };
      renderEntryDetail();
      try {
        const payload = await apiClient.requestJson(entryVersionUrl(versionId));
        entryVersionState = {
          ...entryVersionState,
          pending: false,
          selected: payload.version || null,
          compare: null,
          error: payload.ok === false ? payload.error || "读取版本失败" : ""
        };
      } catch (error) {
        entryVersionState = { ...entryVersionState, pending: false, error: error.message };
      }
      renderEntryDetail();
    }

    async function compareEntryVersion(versionId) {
      if (!versionId) return;
      entryVersionState = { ...entryVersionState, pending: true, error: "" };
      renderEntryDetail();
      try {
        const payload = await apiClient.requestJson(entryVersionCompareUrl(versionId));
        entryVersionState = {
          ...entryVersionState,
          pending: false,
          selected: null,
          compare: payload.ok === false ? null : payload,
          error: payload.ok === false ? payload.error || "对比版本失败" : ""
        };
      } catch (error) {
        entryVersionState = { ...entryVersionState, pending: false, error: error.message };
      }
      renderEntryDetail();
    }

    async function restoreEntryVersion(versionId) {
      if (!versionId || !confirm("确定恢复这个历史版本？当前内容会作为新的版本保留。")) return;
      try {
        const payload = await apiClient.postJson("/api/entries/versions/restore", { versionId, actor: getCurrentUsername() || "当前用户" });
        if (!payload.ok) throw new Error(payload.error || "恢复失败");
        setState(payload.state || getState());
        const entryId = payload.entryId || getSelectedEntryId();
        selectPublishedEntry(entryId);
        entryVersionState = { ...emptyEntryVersionState(entryId), open: false };
        await toggleEntryVersions(entryId);
      } catch (error) {
        entryVersionState = { ...entryVersionState, pending: false, error: error.message };
        renderEntryDetail();
      }
    }

    async function toggleEntryFieldVersions(entryId, field) {
      const normalized = entryVersionPanelView.normalizeEntryVersionField(field);
      const fieldKey = entryVersionPanelView.buildEntryFieldVersionKey(normalized);
      if (!entryId || !fieldKey) return;
      if (entryFieldVersionState.open && entryFieldVersionState.entryId === entryId && entryFieldVersionState.fieldKey === fieldKey) {
        entryFieldVersionState = emptyEntryFieldVersionState();
        renderEntryDetail();
        return;
      }
      entryFieldVersionState = { ...emptyEntryFieldVersionState(), entryId, fieldKey, field: normalized, open: true, pending: true };
      renderEntryDetail();
      try {
        const payload = await apiClient.requestJson(entryVersionsUrl(entryId, 0));
        entryFieldVersionState = {
          entryId,
          fieldKey,
          field: normalized,
          open: true,
          pending: false,
          versions: payload.versions || [],
          total: Number(payload.total || 0),
          hasMore: Boolean(payload.hasMore),
          selected: null,
          error: payload.ok === false ? payload.error || "读取字段版本失败" : ""
        };
      } catch (error) {
        entryFieldVersionState = { ...emptyEntryFieldVersionState(), entryId, fieldKey, field: normalized, open: true, error: error.message };
      }
      renderEntryDetail();
    }

    async function loadMoreEntryFieldVersions(entryId, field) {
      const normalized = entryVersionPanelView.normalizeEntryVersionField(field);
      const fieldKey = entryVersionPanelView.buildEntryFieldVersionKey(normalized);
      if (!entryId || entryFieldVersionState.pending || entryFieldVersionState.entryId !== entryId || entryFieldVersionState.fieldKey !== fieldKey) return;
      entryFieldVersionState = { ...entryFieldVersionState, pending: true, error: "" };
      renderEntryDetail();
      try {
        const offset = (entryFieldVersionState.versions || []).length;
        const payload = await apiClient.requestJson(entryVersionsUrl(entryId, offset));
        const incoming = payload.versions || [];
        entryFieldVersionState = {
          ...entryFieldVersionState,
          pending: false,
          versions: [...(entryFieldVersionState.versions || []), ...incoming],
          total: Number(payload.total || entryFieldVersionState.total || 0),
          hasMore: Boolean(payload.hasMore),
          error: payload.ok === false ? payload.error || "读取字段版本失败" : ""
        };
      } catch (error) {
        entryFieldVersionState = { ...entryFieldVersionState, pending: false, error: error.message };
      }
      renderEntryDetail();
    }

    async function selectEntryFieldVersion(versionId) {
      if (!versionId) return;
      entryFieldVersionState = { ...entryFieldVersionState, pending: true, error: "" };
      renderEntryDetail();
      try {
        const payload = await apiClient.requestJson(entryVersionUrl(versionId));
        entryFieldVersionState = {
          ...entryFieldVersionState,
          pending: false,
          selected: payload.version || null,
          error: payload.ok === false ? payload.error || "读取字段版本失败" : ""
        };
      } catch (error) {
        entryFieldVersionState = { ...entryFieldVersionState, pending: false, error: error.message };
      }
      renderEntryDetail();
    }

    async function restoreEntryFieldVersion(versionId, field) {
      const normalized = entryVersionPanelView.normalizeEntryVersionField(field || entryFieldVersionState.field || {});
      if (!versionId || !entryVersionPanelView.buildEntryFieldVersionKey(normalized)) return;
      const label = entryVersionPanelView.entryVersionFieldLabel(normalized);
      if (!confirm(`确定恢复「${label}」到这个历史版本？当前条目会作为新版本保留。`)) return;
      entryFieldVersionState = { ...entryFieldVersionState, pending: true, error: "" };
      renderEntryDetail();
      try {
        const payload = await apiClient.postJson("/api/entries/versions/restore-field", {
          versionId,
          field: normalized,
          actor: getCurrentUsername() || "当前用户"
        });
        if (!payload.ok) throw new Error(payload.error || "恢复字段失败");
        setState(payload.state || getState());
        const entryId = payload.entryId || getSelectedEntryId();
        selectPublishedEntry(entryId);
        entryFieldVersionState = emptyEntryFieldVersionState();
        await toggleEntryFieldVersions(entryId, normalized);
      } catch (error) {
        entryFieldVersionState = { ...entryFieldVersionState, pending: false, error: error.message };
        renderEntryDetail();
      }
    }

    const selectPublishedEntry = (entryId) => selectPublishedEntryRoute(appViewModel, setSelectedEntryId, entryId);
    const renderEntryVersionPanel = (entry) => entryVersionPanelView.renderEntryVersionPanel(entry, entryVersionState);
    const renderEntryFieldVersionPanel = (entry, field) => entryVersionPanelView.renderEntryFieldVersionPanel(entry, field, entryFieldVersionState);

    return {
      renderEntryVersionPanel,
      renderEntryFieldVersionPanel,
      toggleEntryVersions,
      loadMoreEntryVersions,
      viewEntryVersion,
      compareEntryVersion,
      restoreEntryVersion,
      toggleEntryFieldVersions,
      loadMoreEntryFieldVersions,
      selectEntryFieldVersion,
      restoreEntryFieldVersion
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryVersionController = api;
})(typeof window !== "undefined" ? window : globalThis);
