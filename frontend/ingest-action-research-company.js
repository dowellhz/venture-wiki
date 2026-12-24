(function initWikiIngestActionResearchCompany(global) {
  function create(deps = {}) {
    const {
      $ = () => null,
      apiBase = "",
      apiClient = null,
      setState = () => {},
      reviewViewModel,
      switchView = () => {},
      render = () => {}
    } = deps;

    async function researchCompany(event) {
      event.preventDefault();
      const message = $("#companyResearchMessage");
      const companyName = $("#companyNameInput")?.value.trim() || "";
      const urls = ($("#companyUrlsInput")?.value || "").split(/\n+/).map((url) => url.trim()).filter(Boolean);
      if (!companyName) {
        if (message) message.textContent = "请输入公司名称。";
        return;
      }
      if (!apiBase) {
        if (message) message.textContent = "请用 node server.mjs 启动后端后再使用 AI 补全。";
        return;
      }
      if (message) message.textContent = "正在抓取公开信息并生成草稿...";
      try {
        const payload = await apiClient.postJson("/api/company-research", { companyName, urls, actor: "当前用户" });
        if (!payload.ok) throw new Error(payload.error || "补全失败");
        setState(payload.state);
        reviewViewModel.selectExistingOrFirstDraft(payload.draftId);
        if (message) message.textContent = `已生成「${companyName}」补全草稿，抓取来源 ${payload.fetchedSources?.length || 0} 个。`;
        switchView("review");
        render();
      } catch (error) {
        if (message) message.textContent = `补全失败：${error.message}`;
      }
    }

    return { researchCompany };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIngestActionResearchCompany = api;
})(typeof window !== "undefined" ? window : globalThis);
