(function initWikiIngestActionController(global) {
  const personEnrichmentSourcePayload = typeof require === "function"
    ? require("./person-enrichment-source-payload.js")
    : global.WikiPersonEnrichmentSourcePayload;
  const entryHelpersFactory = typeof require === "function"
    ? require("./ingest-action-entry-helpers.js")
    : global.WikiIngestActionEntryHelpers;
  const researchCompanyFactory = typeof require === "function"
    ? require("./ingest-action-research-company.js")
    : global.WikiIngestActionResearchCompany;
  const submitControllerFactory = typeof require === "function"
    ? require("./ingest-action-submit-controller.js")
    : global.WikiIngestActionSubmitController;
  const paperAnalysisFactory = typeof require === "function"
    ? require("./ingest-action-paper-analysis.js")
    : global.WikiIngestActionPaperAnalysis;
  const prospectusAnalysisFactory = typeof require === "function"
    ? require("./ingest-action-prospectus-analysis.js")
    : global.WikiIngestActionProspectusAnalysis;

  function create(deps = {}) {
    const {
      $ = () => null,
      apiBase = "",
      apiClient = null,
      ingestClient = null,
      getState = () => ({}),
      setState = () => {},
      appViewModel,
      ingestViewModel,
      reviewViewModel,
      backgroundJobController,
      createIngestPending = () => {},
      createRegeneratePending = () => {},
      setIngestPendingStage = () => {},
      failIngestPending = () => {},
      rememberUploader = () => {},
      syncIngestForms = () => {},
      selectedIndustryResearchTemplate = () => "industry_overview",
      industryResearchTemplateLabel = () => "行业概览",
      findExistingEntryForIngest: findExistingEntryForIngestOverride = null,
      normalizeEntryName = entryHelpersFactory?.defaultNormalizeEntryName || ((value) => String(value || "").trim().toLowerCase()),
      parseCompanyAliases = entryHelpersFactory?.defaultParseCompanyAliases || ((value) => Array.isArray(value) ? value : String(value || "").split(/[、,，;；\n\r/｜|]/).map((item) => item.trim()).filter(Boolean)),
      selectEntryRoute = () => {},
      selectWikiTypeRoute = () => {},
      selectCompletedEntryRoute = () => false,
      commitPendingEntrySources = async () => ({ ok: true }),
      clearEntrySourceDirty = () => {},
      collectRegenerateClientSources: collectRegenerateClientSourcesOverride = null,
      runPersonEnrichment = null,
      createDraftFromMaterial = () => {},
      render = () => {},
      renderBackendStatus = () => {},
      switchView = () => {},
      pollBackgroundJob = () => {},
      id = (prefix) => `${prefix}_${Date.now().toString(36)}`,
      alertUser = (message) => global.alert?.(message)
    } = deps;
    const openIndustryHome = () => { selectWikiTypeRoute("行业", { page: 1 }); switchView("wiki"); };
    const { entries, sources } = createIngestActionStateAccess(getState);
    const entryHelpers = entryHelpersFactory?.create?.({
      entries,
      sources,
      findExistingEntryForIngestOverride,
      collectRegenerateClientSourcesOverride,
      normalizeEntryName,
      parseCompanyAliases
    });
    const researchCompanyAction = researchCompanyFactory?.create?.({
      $,
      apiBase,
      apiClient,
      setState,
      reviewViewModel,
      switchView,
      render
    });
    const submitAction = submitControllerFactory?.create?.({
      $,
      apiBase,
      apiClient,
      ingestClient,
      appViewModel,
      ingestViewModel,
      createIngestPending,
      setIngestPendingStage,
      failIngestPending,
      rememberUploader,
      syncIngestForms,
      selectedIndustryResearchTemplate,
      industryResearchTemplateLabel,
      openIndustryHome,
      findExistingEntryForIngest,
      selectEntryRoute,
      selectCompletedEntryRoute,
      createDraftFromMaterial,
      render,
      renderBackendStatus,
      switchView,
      pollBackgroundJob,
      postJsonWithNetworkRetry
    });
    const analysisActionDeps = {
      $,
      apiBase,
      appViewModel,
      ingestViewModel,
      createIngestPending,
      failIngestPending,
      rememberUploader,
      syncIngestForms,
      openIndustryHome,
      selectEntryRoute,
      alertUser,
      render,
      renderBackendStatus,
      switchView,
      pollBackgroundJob,
      postJsonWithNetworkRetry
    };
    const paperAnalysisAction = paperAnalysisFactory?.create?.({
      ...analysisActionDeps,
      openIndustryHome,
      selectEntryRoute
    });
    const prospectusAnalysisAction = prospectusAnalysisFactory?.create?.(analysisActionDeps);

    async function restartRegenerateJob(entryId) {
      const entry = entries().find((item) => item.id === entryId);
      if (!entry || !apiBase || !apiClient) return null;
      const jobId = id("job_regenerate");
      if (ingestViewModel.getPending()) {
        ingestViewModel.patchPending({
          id: jobId,
          jobId,
          status: "running",
          message: "服务重启后旧任务失效，已自动重新提交后台生成任务。"
        });
        reviewViewModel.selectDraft(jobId);
      }
      const payload = await postJsonWithNetworkRetry("/api/entries/regenerate", {
        entryId,
        actor: "当前用户",
        jobId,
        background: true
      });
      if (!payload.ok || !payload.accepted) throw new Error(payload.error || "自动重提后台任务失败");
      appViewModel.setBackendAvailable(true);
      return { jobId: payload.jobId || jobId };
    }

    async function regenerateEntry(entryId) {
      if (!apiBase) {
        alertUser("请通过 http://localhost:1234 打开系统后再重新生成。");
        return;
      }
      const entry = entries().find((item) => item.id === entryId);
      if (!entry) return;
      if (entry.type === "人物") {
        await regeneratePersonEntry(entry);
        return;
      }
      createRegeneratePending(entry);
      setIngestPendingStage(0, "正在上传新增 URL 和补充文件，完成后会交给后台处理。");
      switchView("review");
      render();
      try {
        const committed = await commitPendingEntrySources(entryId, { persistToServer: false });
        if (!committed?.ok) throw new Error("新增来源提交失败");
        const regenerateSources = collectRegenerateClientSources(entryId);
        setIngestPendingStage(1, "资料已提交，后台正在解析新增文件并清洗来源文本。");
        const payload = await postJsonWithNetworkRetry("/api/entries/regenerate", {
          entryId,
          actor: "当前用户",
          jobId: ingestViewModel.getPending()?.jobId,
          background: true,
          clientSources: regenerateSources
        });
        if (!payload.ok) throw new Error(payload.error || "重新生成失败");
        appViewModel.setBackendAvailable(true);
        if (!payload.accepted) throw new Error("后台任务未接受");
        switchView("review");
        render();
        pollBackgroundJob(payload.jobId, {
          stageIndex: 1,
          runningMessage: "后台正在解析补充文件、执行 RAG 召回并交给 DeepSeek 重新整理草稿。",
          failurePrefix: "重新生成失败",
          completedView: "review",
          onMissingJob: () => restartRegenerateJob(entryId),
          onCompleted: (result) => {
            clearEntrySourceDirty(entryId);
            if (selectCompletedEntryRoute(result, entryId, entry.title)) return "wiki";
            reviewViewModel.selectExistingOrFirstDraft(result.draftId);
            return "review";
          }
        });
      } catch (error) {
        if (error.name === "AbortError" || ingestViewModel.getPending()?.status === "cancelled") {
          render();
          return;
        }
        appViewModel.setBackendAvailable(false);
        failIngestPending(`重新生成失败：${error.message}`);
        renderBackendStatus();
      }
    }

    async function regeneratePersonEntry(entry) {
      if (!entry?.id) return;
      if (typeof runPersonEnrichment !== "function") {
        alertUser("人物条目暂未接入引用源补充入口。");
        return;
      }
      setIngestPendingStage(0, "正在提交人物引用源。");
      try {
        const committed = await commitPendingEntrySources(entry.id, { persistToServer: false });
        if (!committed?.ok) throw new Error("新增来源提交失败");
        const sourcesForEnrichment = (committed.sources || []).length
          ? committed.sources
          : collectRegenerateClientSources(entry.id);
        if (!sourcesForEnrichment.length) {
          alertUser("请先添加人物资料 URL 或上传资料文件。");
          return;
        }
        let successCount = 0;
        for (const source of sourcesForEnrichment) {
          const payload = personEnrichmentSourcePayload.buildPersonEnrichmentPayloadFromSource(source);
          if (!payload) continue;
          const result = await runPersonEnrichment(entry.id, payload);
          if (result?.ok !== false) successCount += 1;
        }
        if (!successCount) throw new Error("没有可用于人物补全的引用源内容");
        clearEntrySourceDirty(entry.id);
        appViewModel.setBackendAvailable?.(true);
        switchView("wiki");
        render();
      } catch (error) {
        appViewModel.setBackendAvailable?.(false);
        renderBackendStatus();
        alertUser(`人物资料补充失败：${error.message}`);
      }
    }

    function postJsonWithNetworkRetry(route, body, options = {}) {
      return backgroundJobController.postJsonWithNetworkRetry(route, body, options);
    }

    function collectRegenerateClientSources(entryId) {
      return entryHelpers.collectRegenerateClientSources(entryId);
    }

    function findExistingEntryForIngest(type, name) {
      return entryHelpers.findExistingEntryForIngest(type, name);
    }

    return {
      processIngestion: submitAction.processIngestion,
      processPaperAnalysis: paperAnalysisAction.processPaperAnalysis,
      processProspectusAnalysis: prospectusAnalysisAction.processProspectusAnalysis,
      restartRegenerateJob,
      regenerateEntry,
      researchCompany: researchCompanyAction.researchCompany,
      postJsonWithNetworkRetry,
      findExistingEntryForIngest,
      collectRegenerateClientSources
    };
  }

  function createIngestActionStateAccess(getState) {
    const state = () => {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    };
    return {
      entries: () => Array.isArray(state().entries) ? state().entries : [],
      sources: () => Array.isArray(state().sources) ? state().sources : []
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIngestActionController = api;
})(typeof window !== "undefined" ? window : globalThis);
