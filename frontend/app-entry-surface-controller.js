(function initWikiAppEntrySurfaceController(global) {
  function create(deps = {}) {
    const {
      entryDetailViewModel,
      entryDetailPageController,
      entryDetailController,
      entryQaView,
      getCurrentView = () => "",
      getWikiDirectoryType = () => "公司",
      renderEntryDetail = () => "",
      renderUsCompanyDirectory = () => "",
      renderBreadcrumb = () => "",
      escapeHtml = (value) => String(value ?? ""),
      alertUser = () => {}
    } = deps;

    function renderLiveEntryBanner(entryId) {
      const updates = entryDetailViewModel.getLiveEntryUpdates(entryId);
      if (!updates.length) return "";
      return `
    <div class="ai-live-banner">
      <strong>AI 入库实时更新</strong>
      <span>已生成 ${updates.length} 个字段，后台完成后会保存为正式内容。</span>
    </div>
  `;
    }

    function renderCurrentEntrySurface(options = {}) {
      if (getCurrentView() === "us") return renderUsCompanyDirectory(options);
      return renderEntryDetail(options);
    }

    function renderMissingEntryDetail(entryId) {
      const type = getWikiDirectoryType() || "公司";
      return `
    <article class="wiki-article">
      ${renderBreadcrumb([{ label: "知识目录", action: "home" }, { label: type, type }])}
      <section class="wiki-section">
        <h3>未找到条目</h3>
        <p class="muted-text">没有找到条目 ${escapeHtml(entryId)}。可能是数据还在从后端加载，或该条目已被删除。</p>
      </section>
    </article>
  `;
    }

    async function rebuildResearchGraph(entryId) {
      const result = await entryDetailController.rebuildResearchGraph(entryId);
      if (!result?.ok) alertUser(`研究图谱重建失败：${result?.error || "未知错误"}`);
      return result;
    }

    return {
      renderLiveEntryBanner,
      renderCurrentEntrySurface,
      renderMissingEntryDetail,
      renderEntryDetailFromLiveUpdate: () => entryDetailPageController.renderEntryDetailFromLiveUpdate(),
      flushDeferredEntryDetailRender: () => entryDetailPageController.flushDeferredEntryDetailRender(),
      rebuildResearchGraph,
      renderEntryQaFloat: (entry) => entryQaView.renderEntryQaFloat(entry)
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppEntrySurfaceController = api;
})(typeof window !== "undefined" ? window : globalThis);
