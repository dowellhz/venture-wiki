(function initWikiAppResidualActionController(global) {
  function create(deps = {}) {
    const {
      $ = () => null,
      apiBase = "",
      apiClient = null,
      appViewModel,
      adminViewModel = null,
      postJsonWithNetworkRetry = async () => ({}),
      hydrateWikiLintStatus = async () => {},
      syncIngestForms = () => {},
      switchView = () => {},
      render = () => {},
      renderBackendStatus = () => {}
    } = deps;

    function openIngestForType(type) {
      const normalizedType = ["行业", "人物"].includes(type) ? type : "公司";
      const nameInput = normalizedType === "行业"
        ? $("#researchReportNameInput")
        : normalizedType === "人物"
          ? $("#personNameIngestInput")
          : $("#companyNameIngestInput");
      if (nameInput) nameInput.value = "";
      syncIngestForms();
      switchView("ingest");
      render();
      nameInput?.focus();
    }

    function openPaperAnalysisIngest() {
      const titleInput = $("#paperAnalysisTitleInput") || $("#paperAnalysisIndustryInput");
      const urlInput = $("#paperAnalysisUrlInput");
      const fileInput = $("#paperAnalysisFileInput");
      const focusInput = $("#paperAnalysisFocusInput");
      const message = $("#paperAnalysisMessage");
      if (titleInput) titleInput.value = "";
      if (urlInput) urlInput.value = "";
      if (fileInput) fileInput.value = "";
      if (focusInput) focusInput.value = "";
      if (message) message.textContent = "";
      syncIngestForms();
      switchView("ingest");
      render();
      titleInput?.focus?.();
    }

    function openProspectusAnalysisIngest() {
      const companyInput = $("#prospectusAnalysisCompanyInput");
      const urlInput = $("#prospectusAnalysisUrlInput");
      const fileInput = $("#prospectusAnalysisFileInput");
      const focusInput = $("#prospectusAnalysisFocusInput");
      const message = $("#prospectusAnalysisMessage");
      if (companyInput) companyInput.value = "";
      if (urlInput) urlInput.value = "";
      if (fileInput) fileInput.value = "";
      if (focusInput) focusInput.value = "";
      if (message) message.textContent = "";
      syncIngestForms();
      switchView("ingest");
      render();
      companyInput?.focus?.();
    }

    async function researchWikiLintFinding(findingId) {
      if (!apiBase || !apiClient || !findingId) return;
      try {
        const payload = await postJsonWithNetworkRetry("/api/wiki-lint/remediation/prepare", {
          findingId,
          actor: "前端 AI 补全"
        });
        if (!payload.ok) throw new Error(payload.error || "AI 补全失败");
        if (payload.state) adminViewModel?.applyWikiLintStatus?.(payload.state, { replaceState: true });
        adminViewModel?.invalidateWikiLintStatus?.();
        await hydrateWikiLintStatus();
        appViewModel.setBackendAvailable(true);
        adminViewModel?.setModelTestResult?.(describeRemediationResult(payload));
        render();
      } catch (error) {
        appViewModel.setBackendAvailable(false);
        adminViewModel?.setModelTestResult?.({ ok: false, error: `AI 补全失败：${error.message}` });
        renderBackendStatus();
      }
    }

    function describeRemediationResult(payload) {
      const scheduled = payload.scheduled || [];
      const failed = scheduled.find(item => item.ok === false);
      if (failed) return { ok: false, error: `修复未能排队，当前内容已保留：${failed.error || "请稍后重试"}` };
      if (payload.blocked?.length) return { ok: false, error: "暂无法自动修复：需要核验公司归属或修复依据，当前内容已保留。" };
      if (scheduled.some(item => item.queued || ["already_queued", "entry_busy"].includes(item.reason))) {
        return { ok: true, message: "修复任务已排队，将自动执行；可稍后查看结果。" };
      }
      if (scheduled.some(item => item.reason === "retry_exhausted")) return { ok: false, error: "自动修复已达到本轮重试上限，当前内容已保留。" };
      if (scheduled.some(item => item.reason === "cancelled")) return { ok: false, error: "修复任务已取消，当前内容已保留。" };
      if (scheduled.length) return { ok: true, message: "本次没有新增修复任务，请查看已有结果及任务状态。" };
      if ((payload.executions || []).some(item => item.stage === "applied" && item.status === "succeeded")) {
        return { ok: true, message: "修复已应用，请查看更新后的内容。" };
      }
      return { ok: true, message: "AI 修补已生成，请在清洗项中查看结果。" };
    }

    return {
      openIngestForType,
      openPaperAnalysisIngest,
      openProspectusAnalysisIngest,
      researchWikiLintFinding
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppResidualActionController = api;
})(typeof window !== "undefined" ? window : globalThis);
