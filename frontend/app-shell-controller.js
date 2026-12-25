(function initWikiAppShellController(global) {
  const support = typeof require === "function" ? require("./app-shell-support.js") : global.WikiAppShellSupport;
  const pagination = typeof require === "function" ? require("../shared/directory-pagination.js") : global.WikiDirectoryPagination;
  const { COMPANY_DIRECTORY_PAGE_SIZE } = pagination;
  const { defaultShouldHydrateAuxiliaryForView, preserveLoadedEntryDetails } = support;
  function createActiveViewRenderer(deps, { workspace, getCurrentView, renderEntryDetail, renderAdmin }) {
    const {
      renderDrafts = () => {},
      renderSources = () => {},
      renderQa = () => {},
      renderPipeline = () => {},
      renderFinancingRadar = () => {},
      renderUsCompanyDirectory = () => {},
      renderUsCompanyRadar = () => {}, renderLegalDocument = () => {},
      renderSystemStatus = () => {},
      ensureAuthUsersForCurrentView = () => {}
    } = deps;
    return function renderActiveView() {
      const currentView = getCurrentView();
      if (currentView === "wiki") {
        renderEntryDetail({ deferForInteraction: true });
        return;
      }
      if (workspace.waitForWorkspace()) return;
      if (currentView === "review") {
        renderDrafts();
        return;
      }
      if (currentView === "sources") {
        renderSources();
        return;
      }
      if (currentView === "qa") {
        renderQa();
        return;
      }
      if (currentView === "pipeline") {
        renderPipeline();
        return;
      }
      if (currentView === "radar") {
        renderFinancingRadar();
        return;
      }
      if (currentView === "us") {
        renderUsCompanyDirectory();
        return;
      }
      if (currentView === "us-radar") {
        renderUsCompanyRadar();
        return;
      }
      if (currentView === "legal") return renderLegalDocument();
      if (currentView === "status") {
        renderSystemStatus();
        return;
      }
      if (currentView === "admin" || currentView === "user" || currentView === "feishu") {
        ensureAuthUsersForCurrentView();
        renderAdmin();
      }
    };
  }

  function create(deps = {}) {
    const {
      $ = () => null,
      $$ = () => [],
      apiBase = "",
      stateClient,
      entryDetailViewModel,
      getState = () => null,
      appViewModel,
      adminViewModel,
      authViewModel,
      reviewViewModel,
      renderSchedulerController,
      renderAuthScreen = () => {},
      cleanupReviewUpdateLogPanel = () => {},
      saveState = () => {},
      enforceViewPermissions = () => {},
      renderNavigationPermissions = () => {},
      renderBackendStatus = () => {},
      renderMetrics = () => {},
      renderTypeFilters = () => {},
      renderGlobalSearchResults = () => {},
      renderWatchList = () => {},
      renderTokenUsage = () => {},
      renderEntryDetail = () => {},
      renderAdmin = () => {},
      hydrateServerAuxiliaryState: externalHydrateServerAuxiliaryState = null,
      hydrateAuthUsers = async () => {},
      isCurrentUserAdmin = () => false,
      canAccessView = () => true,
      applyRouteFromUrl = () => {},
      selectCompanyDirectoryRoute = () => {},
      syncUrlState = () => {},
      shouldPreserveRuntimeConfigDraft = () => false,
      getCurrentView = () => "",
      getWikiDirectoryType = () => "",
      setCurrentView = () => {},
      shouldHydrateAuxiliaryForView = defaultShouldHydrateAuxiliaryForView,
      usDirectory = null,
      wikiDirectoryViewModel = null,
      companyDirectoryPageController = null
    } = deps;
    const {
      normalizeRouteView,
      enforceCurrentViewPermissions,
      shouldDeferAppRender,
      hasActiveDocumentSelection,
      flushDeferredAppRender
    } = support.createDelegates({ appViewModel, canAccessView, getCurrentView, setCurrentView, renderSchedulerController });

    const workspace = support.createWorkspaceLoader({
      query: $, stateClient, getState, getAuthState: () => authViewModel.getAuthState(), getCurrentView,
      readerBusy: () => {
        if (getCurrentView() === "us") {
          const us = usDirectory?.getRenderState?.();
          return us?.selectedCompanyLoading || us?.hydrating;
        }
        const id = appViewModel.getUiState?.().selectedEntryId;
        return getCurrentView() === "wiki" && id && entryDetailViewModel?.getEntryHydrationStatus?.(id) === "loading";
      },
      onReady: (state) => {
        appViewModel.replaceState(state);
        reviewViewModel.selectExistingOrClear?.();
        renderMetrics();
        renderTypeFilters();
        const view = getCurrentView();
        if (view === "review" || view === "admin") renderActiveView();
        const ui = appViewModel.getUiState?.();
        if (view === "wiki" && ui?.directoryLayout === "cards" && !ui.selectedEntryId) {
          renderEntryDetail({ deferForInteraction: true });
        }
      }
    });

    const renderActiveView = createActiveViewRenderer(deps, { workspace, getCurrentView, renderEntryDetail, renderAdmin });

    function render(options = {}) {
      if (!options.force && shouldDeferAppRender()) {
        appViewModel.setDeferredAppRender(true);
        return;
      }
      appViewModel.setDeferredAppRender(false);
      renderAuthScreen();
      if (apiBase && !authViewModel.getAuthState().authenticated) {
        if (!authViewModel.getAuthState().loading) {
          workspace.reset();
          usDirectory?.resetSession?.();
          wikiDirectoryViewModel?.invalidateCompanyDirectoryCache?.();
        }
        return;
      }
      cleanupReviewUpdateLogPanel();
      saveState();
      enforceViewPermissions();
      updateViewShell();
      renderBackendStatus();
      renderMetrics();
      renderTypeFilters();
      renderGlobalSearchResults();
      renderWatchList();
      renderTokenUsage();
      renderActiveView();
      renderNavigationPermissions();
    }

    async function hydrateServerState() {
      if (!apiBase) {
        renderBackendStatus();
        return;
      }
      try {
        const payload = await stateClient.hydrateServerCoreBundle();
        await applyServerCorePayload(payload);
      } catch {
        appViewModel.setBackendAvailable(false);
        appViewModel.setBackendHydrated(false);
        renderBackendStatus();
      }
    }

    async function applyServerCorePayload(payload) {
      appViewModel.setBackendAvailable(true);
      if (payload) adminViewModel.setServerInfo(payload.serverInfo);
      const hasSeededCompanyRoot = Boolean(payload?.state?.directoryPages?.companyRoot);
      const seededCompanyRoot = hasSeededCompanyRoot ? (companyDirectoryPageController?.normalizeCompanyPage?.(payload.state.directoryPages.companyRoot, COMPANY_DIRECTORY_PAGE_SIZE) || payload.state.directoryPages.companyRoot) : null;
      if (payload?.state) {
        if (seededCompanyRoot) wikiDirectoryViewModel?.setRemoteCompanyPage?.({ type: "公司", page: 1, pageSize: COMPANY_DIRECTORY_PAGE_SIZE, level1: "", level2: "", layout: "list" }, seededCompanyRoot);
        appViewModel.replaceState(preserveLoadedEntryDetails(payload.state, getState()));
        selectCompanyDirectoryRoute();
        reviewViewModel.selectExistingOrClear?.();
        applyRouteFromUrl({ replace: true });
      }
      workspace.start();
      appViewModel.setBackendHydrated(true);
      switchView(getCurrentView(), { replace: true, hydrateAuxiliary: false });
      render();
      refreshActiveWikiDirectory(hasSeededCompanyRoot);
      if (shouldHydrateAuxiliaryForView(getCurrentView())) {
        await hydrateServerAuxiliaryState();
      } else {
        hydrateServerTokenUsage().catch(() => {});
      }
    }

    function refreshActiveWikiDirectory(hasSeededCompanyRoot) {
      if (getCurrentView() !== "wiki") return;
      const type = String(getWikiDirectoryType() || "").trim();
      if (!type) return;
      if (type !== "公司") {
        companyDirectoryPageController?.renderDirectoryPageRoute?.().catch?.(() => {});
        return;
      }
      if (!hasSeededCompanyRoot) return;
      if (companyDirectoryPageController?.needsCompanyListHydration && !companyDirectoryPageController.needsCompanyListHydration()) return;
      companyDirectoryPageController?.renderCompanyPageRoute?.().catch?.(() => {});
    }
    async function hydrateServerAuxiliaryState() {
      if (typeof externalHydrateServerAuxiliaryState === "function") {
        return externalHydrateServerAuxiliaryState();
      }
      try {
        const payload = await stateClient.hydrateServerAuxiliaryBundle();
        if (!payload) return;
        if (!shouldPreserveRuntimeConfigDraft()) adminViewModel.setRuntimeConfig(payload.runtimeConfig || null);
        adminViewModel.setModelConfig(adminViewModel.getRuntimeConfig()?.model || payload.modelConfig);
        appViewModel.setAuditEvents(payload.auditEvents);
        adminViewModel.setTokenUsage(payload.tokenUsage || null);
        appViewModel.setBackendAvailable(true);
        if (getCurrentView() === "wiki") {
          renderBackendStatus();
          renderTokenUsage();
          return;
        }
        render();
      } catch {
        appViewModel.setBackendAvailable(false);
        renderBackendStatus();
      }
    }

    async function hydrateServerTokenUsage() {
      if (!stateClient?.hydrateTokenUsage) return null;
      const payload = await stateClient.hydrateTokenUsage();
      adminViewModel.setTokenUsage(payload || null);
      renderTokenUsage();
      return payload;
    }

    function switchView(view, options = {}) {
      appViewModel.selectView(view);
      enforceViewPermissions();
      updateViewShell();
      if (options.syncUrl !== false) syncUrlState({ replace: options.replace !== false });
      if (getCurrentView() === "user" && isCurrentUserAdmin() && !authViewModel.getAuthUsersHydrating()) {
        hydrateAuthUsers().then(() => {
          if (getCurrentView() === "user") renderAdmin();
        });
      }
      if (options.hydrateAuxiliary !== false && shouldHydrateAuxiliaryForView(getCurrentView())) {
        hydrateServerAuxiliaryState().catch(() => {});
      }
    }

    function updateViewShell() {
      const currentView = getCurrentView();
      if (currentView !== "us" && usDirectory?.hasSelectedCompany?.()) {
        usDirectory.clearCompanyDetail();
      }
      $$(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.view === currentView));
      if (currentView !== "wiki") $$(".filter-chip.active").forEach((button) => button.classList.remove("active"));
      $$(".view").forEach((section) => section.classList.toggle("active", section.id === "view-" + currentView));
      const titles = {
        wiki: "结构化 Wiki 条目、来源引用与版本历史",
        us: "US 公司目录", legal: "法律文档问答与引用定位",
        ingest: "文件上传、目录同步占位与 AI 入库流水线",
        review: "AI 更新、修正与发布",
        qa: "基于已发布 Wiki 内容的问答与引用",
        sources: "来源记录、文件版本与贡献关系",
        radar: "融资雷达、候选发现与自动入库",
        status: "系统资源与后台任务状态",
        "us-radar": "US 公司发现、补全与自动决策",
        user: "用户与访问权限管理",
        admin: "数据源、模型、清洗与分类配置",
        feishu: "飞书连接、事件订阅与消息入库"
      };
      const pageTitle = $("#pageTitle");
      if (pageTitle) pageTitle.textContent = titles[currentView] || titles.wiki;
    }

    return { render, hydrateServerState, applyServerCorePayload, hydrateServerAuxiliaryState, renderActiveView, switchView, updateViewShell, normalizeRouteView, enforceCurrentViewPermissions, shouldDeferAppRender, hasActiveDocumentSelection, flushDeferredAppRender };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppShellController = api;
})(typeof window !== "undefined" ? window : globalThis);
