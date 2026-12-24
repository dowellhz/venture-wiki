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
    async function refreshSelectedUsCompanyDetail() {
      const currentState = usCompanyRadarViewModel.getRenderState();
      const id = String(currentState.selectedCompanyId || "").trim();
      if (!id || currentState.selectedCompanyLoading || !currentState.selectedCompanyDetail?.company) return false;
      try {
        const payload = await apiClient.requestJson(`/api/us-company/detail?id=${encodeURIComponent(id)}`);
        if (!payload?.ok) throw new Error(payload?.error || "US 公司详情加载失败");
        const latestState = usCompanyRadarViewModel.getRenderState();
        if (latestState.selectedCompanyId && latestState.selectedCompanyId !== id) return false;
        mergeUsCompanyDetailPayload(payload);
        usCompanyRadarViewModel.applyCompanyDetail?.(payload);
        return true;
      } catch (error) {
        usCompanyRadarViewModel.failCompanyDetail?.(error);
        return false;
      }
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
      usCompanyRadarViewModel.beginCompanyDetail(id, { loadingCompanyTitle: options.loadingCompanyTitle || "" });
      if (options.syncUrl !== false) syncUrlState();
      renderUsCompanyDirectory();
      try {
        const payload = await apiClient.requestJson(`/api/us-company/detail?id=${encodeURIComponent(id)}`);
        if (!payload?.ok) throw new Error(payload?.error || "US 公司详情加载失败");
        const latestState = usCompanyRadarViewModel.getRenderState();
        if (latestState.selectedCompanyId && latestState.selectedCompanyId !== id) return;
        mergeUsCompanyDetailPayload(payload);
        usCompanyRadarViewModel.applyCompanyDetail(payload);
        if (options.syncUrl !== false) syncUrlState();
      } catch (error) {
        usCompanyRadarViewModel.failCompanyDetail(error);
      }
      renderUsCompanyDirectory();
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
        usCompanyRadarViewModel.clearCompanyDetail();
        syncUrlState();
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
        if (payload.detail?.company) {
          mergeUsCompanyDetailPayload(payload.detail);
          usCompanyRadarViewModel.applyCompanyDetail?.(payload.detail);
        } else {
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
