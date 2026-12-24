(function initWikiEntryActionSupport(global) {
  function createStateAccess({ getState, getDisplayState }) {
    const state = () => {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    };
    const entries = () => Array.isArray(state().entries) ? state().entries : [];
    const usCompanyEntries = () => Array.isArray(getState()?.usCompanyEntries) ? getState().usCompanyEntries : [];
    function entryMatchesId(entry = {}, entryId = "") {
      const id = String(entryId || "").trim();
      return Boolean(id) && [entry.id, entry.entryId, entry.companyId]
        .some((value) => String(value || "").trim() === id);
    }
    const displayEntries = () => Array.isArray(getDisplayState()?.entries) ? getDisplayState().entries : entries();
    const findEntry = (entryId) => displayEntries().find((item) => item?.id === entryId)
      || usCompanyEntries().find((item) => entryMatchesId(item, entryId));
    function isUsCompanyEntry(entry = {}) {
      if (!entry || entry.type !== "公司") return false;
      if (entry.__usCompanyEntryLike || entry.usCompanyNative) return true;
      const tags = Array.isArray(entry.tags) ? entry.tags : [];
      return entry.origin === "us_company_radar" || entry.channel === "US雷达"
        || entry.sourceType === "US公司雷达" || tags.includes("US")
        || usCompanyEntries().some((item) => entryMatchesId(item, entry.id));
    }
    const isLikelyUsCompanyId = (entryId = "") => /^us_company(?:_|$)/.test(String(entryId || "").trim());
    return { state, entries, findEntry, isUsCompanyEntry, isLikelyUsCompanyId };
  }

  function createUi(d) {
    function startEntryFieldEdit(entryId, kind) {
      const entry = d.findEntry(entryId);
      d.entryDetailViewModel?.startFieldEdit?.(entryId, kind);
      if (!d.isUsCompanyEntry(entry) && !d.isLikelyUsCompanyId(entryId)) d.selectPublishedEntry(entryId);
      d.renderEntryDetail();
    }
    function startEntrySectionEdit(entryId, title) {
      const entry = d.findEntry(entryId);
      d.entryDetailViewModel?.startSectionEdit?.(entryId, title);
      if (!d.isUsCompanyEntry(entry) && !d.isLikelyUsCompanyId(entryId)) d.selectPublishedEntry(entryId);
      d.renderEntryDetail();
    }
    function cancelEntryInlineEdit() {
      d.entryDetailViewModel?.cancelInlineEdit?.();
      d.renderEntryDetail();
    }
    function download(entryId, format) {
      const entry = d.findEntry(entryId);
      if (!entry) return;
      if (!d.appViewModel.getBackendAvailable()) {
        const labels = { pdf: "PDF 导出", pptx: "PPT 导出", markdown: "Markdown 下载" };
        d.alertUser(`${labels[format] || "文件下载"}需要后端服务运行。`);
        return;
      }
      d.navigateTo(d.apiPath(`/api/entries/${format}?entryId=${encodeURIComponent(entry.id)}`));
    }
    async function downloadPptx(entryId) {
      const entry = d.findEntry(entryId);
      if (!entry) return;
      if (!d.appViewModel.getBackendAvailable()) {
        d.alertUser("PPT 导出需要后端服务运行。");
        return;
      }
      if (!d.apiClient?.requestJson) {
        d.alertUser("PPT 任务客户端未加载，请刷新页面后重试。");
        return;
      }
      try {
        const suffix = `entryId=${encodeURIComponent(entry.id)}`;
        const submitted = await d.apiClient.requestJson(`/api/entries/pptx/jobs?${suffix}`, { method: "POST" });
        if (!submitted.ok) throw new Error(submitted.error || "PPT 任务创建失败");
        if (!submitted.ready) d.alertUser("PPT 正在后台生成，完成后会自动开始下载。");
        await waitUntilReady(suffix);
        d.navigateTo(d.apiPath(`/api/entries/pptx?${suffix}`));
      } catch (error) {
        d.alertUser(`PPT 下载失败：${error.message}`);
      }
    }
    async function waitUntilReady(suffix) {
      for (let attempt = 0; attempt < 300; attempt += 1) {
        const status = await d.apiClient.requestJson(`/api/entries/pptx/status?${suffix}`);
        if (!status.ok) throw new Error(status.error || "PPT 状态读取失败");
        if (status.status === "ready") return;
        if (status.status === "failed") throw new Error(status.artifact?.error || "PPT 生成失败");
        await new Promise((resolve) => { setTimeout(resolve, 2000); });
      }
      throw new Error("PPT 生成超时，可稍后再次点击下载");
    }
    return {
      startEntryFieldEdit, startEntrySectionEdit, cancelEntryInlineEdit,
      downloadEntryPdf: (entryId) => download(entryId, "pdf"),
      downloadEntryPptx: downloadPptx,
      downloadEntryMarkdown: (entryId) => download(entryId, "markdown")
    };
  }

  const api = { createStateAccess, createUi };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryActionSupport = api;
})(typeof window !== "undefined" ? window : globalThis);
