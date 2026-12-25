(function initWikiUsCompanyRadarDirectoryDetailActions(global) {
  const { escapeAttributeValue } = global.WikiAppUtilityController || require("../app-utility-controller.js");
  function createUsCompanyRadarDirectoryDetailActions({
    apiBase = "",
    apiClient = null,
    apiPath = (path) => path,
    usCompanyRadarViewModel,
    hydrateAuditEvents = async () => {},
    renderUsCompanyDirectory = () => {},
    mergeUsCompanyDetailPayload = () => {},
    syncUrlState = () => {},
    getCurrentView = () => "",
    windowRef = global,
    documentRef = global.document,
    confirmUser = (message) => windowRef.confirm?.(message),
    alertUser = (message) => windowRef.alert?.(message)
  } = {}) {
    async function readSelectedDetail(id, { refresh = false, sync = false } = {}) {
      const signal = usCompanyRadarViewModel.beginDetailRead?.();
      const current = () => {
        const selected = usCompanyRadarViewModel.getRenderState().selectedCompanyId;
        return !signal?.aborted && (selected === undefined || selected === id);
      };
      try {
        const payload = await apiClient.requestJson(
          `/api/us-company/detail?id=${encodeURIComponent(id)}&view=page`, { signal }
        );
        if (!current()) return false;
        if (!payload?.ok) throw new Error(payload?.error || "US 公司详情加载失败");
        mergeUsCompanyDetailPayload(payload);
        usCompanyRadarViewModel.applyCompanyDetail(payload);
        if (sync) syncUrlState();
        if (!refresh) renderUsCompanyDirectory();
        return true;
      } catch (error) {
        if (!current()) return false;
        if (!refresh) {
          usCompanyRadarViewModel.failCompanyDetail(error);
          renderUsCompanyDirectory();
        } else usCompanyRadarViewModel.failAction?.(error);
        return false;
      }
    }

    async function refreshSelectedUsCompanyDetail() {
      const state = usCompanyRadarViewModel.getRenderState();
      const id = String(state.selectedCompanyId || "").trim();
      if (!id || state.selectedCompanyLoading || !state.selectedCompanyDetail?.company) return false;
      return readSelectedDetail(id, { refresh: true });
    }

    function renderUsCompanyDirectoryPreservingDetailScroll() {
      const renderState = usCompanyRadarViewModel.getRenderState();
      const shouldRestore = Boolean(
        renderState.selectedCompanyId
        && documentRef?.querySelector?.("#usCompanyDirectoryView .wiki-article")
      );
      const scrollY = Number(windowRef?.scrollY || windowRef?.pageYOffset || 0);
      renderUsCompanyDirectory();
      if (!shouldRestore || !windowRef?.requestAnimationFrame || typeof windowRef.scrollTo !== "function") return;
      windowRef.requestAnimationFrame(() => {
        windowRef.requestAnimationFrame(() => {
          if (getCurrentView() !== "us") return;
          const currentState = usCompanyRadarViewModel.getRenderState();
          if (!currentState.selectedCompanyId || currentState.selectedCompanyId !== renderState.selectedCompanyId) return;
          windowRef.scrollTo({ top: scrollY, left: 0, behavior: "auto" });
        });
      });
    }

    async function openUsCompanyDetail(companyId = "", options = {}) {
      const id = String(companyId || "").trim();
      if (!id || !apiBase || !apiClient) return;
      const currentState = usCompanyRadarViewModel.getRenderState();
      if (
        currentState.selectedCompanyId === id
        && (currentState.selectedCompanyLoading || currentState.selectedCompanyDetail?.company)
        && options.force !== true
      ) {
        if (options.syncUrl !== false) syncUrlState();
        return;
      }
      const state = usCompanyRadarViewModel.beginCompanyDetail(id, {
        loadingCompanyTitle: options.loadingCompanyTitle || "",
        ...(options.force ? { force: true } : {})
      });
      if (options.syncUrl !== false) syncUrlState();
      if (state?.selectedCompanyDetail?.company) {
        mergeUsCompanyDetailPayload(state.selectedCompanyDetail);
        renderUsCompanyDirectory();
        return;
      }
      renderUsCompanyDirectory();
      await readSelectedDetail(id, { sync: options.syncUrl !== false });
    }

    function closeUsCompanyDetail(options = {}) {
      usCompanyRadarViewModel.clearCompanyDetail();
      if (options.syncUrl !== false) syncUrlState();
      renderUsCompanyDirectory();
    }

    async function deleteUsCompanyDetail(companyId = "") {
      const id = String(companyId || "").trim();
      if (!id || !apiBase || !apiClient) return;
      const renderState = usCompanyRadarViewModel.getRenderState();
      const detail = renderState.selectedCompanyDetail || {};
      const company = detail.company || detail.entry || {};
      const title = company.title || company.nameEn || company.companyName || id;
      if (!confirmUser(`确定删除 US 公司「${title}」吗？\n\n关联雷达候选会恢复为可生成状态。`)) return;
      usCompanyRadarViewModel.beginAction("delete-company");
      renderUsCompanyDirectory();
      try {
        const payload = await apiClient.postJson("/api/us-company/delete", { companyId: id, actor: "当前用户" });
        if (!payload?.ok) throw new Error(payload?.error || "删除失败");
        usCompanyRadarViewModel.applyActionStatus(payload, payload.message || "已删除 US 公司");
        if (usCompanyRadarViewModel.getRenderState().selectedCompanyId === id) {
          usCompanyRadarViewModel.clearCompanyDetail();
          syncUrlState();
        }
        await hydrateAuditEvents();
      } catch (error) {
        usCompanyRadarViewModel.failAction(error);
        alertUser(`删除失败：${error.message}`);
      }
      renderUsCompanyDirectory();
    }

    async function supplementUsCompanySources(companyId = "", urlTextOverride = "") {
      const id = String(companyId || "").trim();
      if (!id || !apiBase || !apiClient) return;
      const escaped = escapeAttributeValue(id);
      const element = documentRef?.querySelector?.(`[data-us-company-source-urls="${escaped}"]`);
      const urlText = String(urlTextOverride || element?.value || "").trim();
      if (!urlText) return;
      usCompanyRadarViewModel.beginAction("supplement-company-sources");
      renderUsCompanyDirectoryPreservingDetailScroll();
      try {
        const payload = await apiClient.postJson("/api/us-company/sources/supplement", {
          companyId: id,
          urlText,
          manualRetry: true,
          actor: "当前用户"
        });
        if (!payload?.ok) throw new Error(payload?.error || "补充来源失败");
        usCompanyRadarViewModel.applyActionStatus(payload, payload.message || "来源处理完成");
        if (payload.detail?.company && usCompanyRadarViewModel.getRenderState().selectedCompanyId === id) {
          mergeUsCompanyDetailPayload(payload.detail);
          usCompanyRadarViewModel.applyCompanyDetail?.(payload.detail);
        } else if (!payload.detail?.company) {
          alertUser(payload.message || "没有可写入的来源");
        }
        await hydrateAuditEvents();
      } catch (error) {
        usCompanyRadarViewModel.failAction(error);
        alertUser(`补充来源失败：${error.message}`);
      }
      renderUsCompanyDirectoryPreservingDetailScroll();
    }

    function downloadUsCompanyPdf(companyId = "") {
      const id = String(companyId || "").trim();
      if (!id) return;
      if (!apiBase || !apiClient) {
        alertUser("PDF 导出需要后端服务运行。");
        return;
      }
      const href = apiPath(`/api/us-company/pdf?id=${encodeURIComponent(id)}`);
      if (typeof windowRef.location?.assign === "function") windowRef.location.assign(href);
      else windowRef.location.href = href;
    }

    return {
      closeUsCompanyDetail,
      deleteUsCompanyDetail,
      downloadUsCompanyPdf,
      openUsCompanyDetail,
      refreshSelectedUsCompanyDetail,
      renderUsCompanyDirectoryPreservingDetailScroll,
      supplementUsCompanySources
    };
  }

  const api = { createUsCompanyRadarDirectoryDetailActions };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyRadarDirectoryDetailActions = api;
})(typeof window !== "undefined" ? window : globalThis);
