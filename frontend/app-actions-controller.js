(function initWikiAppActionsController(global) {
  function create(deps = {}) {
    const {
      appViewModel,
      stateClient,
      wikiDirectoryViewModel,
      getCurrentView = () => "",
      getWikiDirectoryType = () => "",
      getDirectoryLevel1 = null,
      getDirectoryLevel2 = null,
      getDirectoryLayout = null,
      getCompanyDirectoryLevel1 = () => "",
      getCompanyDirectoryLevel2 = () => "",
      getCompanyDirectoryLayout = () => "cards",
      getResearchGraphFilter = () => null,
      selectWikiHomeRoute = () => {},
      selectWikiTypeRoute = () => {},
      selectCompanyDirectoryRoute = () => {},
      selectEntryRoute = () => {},
      switchView = () => {},
      renderWikiRoute = () => {},
      renderWikiEntryRoute = renderWikiRoute,
      renderWikiDirectoryRoute = renderWikiRoute,
      renderWikiDirectoryPageRoute = renderWikiDirectoryRoute,
      renderCompanyDirectoryPageRoute = renderWikiDirectoryRoute,
      syncUrlState = () => {},
      render = () => {},
      deferRender = (callback) => callback(),
      clearGlobalSearch = () => {},
      hydrateFinancingRadarStatus = () => {},
      hydrateUsCompanyRadarStatus = () => {},
      ...actions
    } = deps;
    const readDirectoryLevel1 = () => typeof getDirectoryLevel1 === "function" ? getDirectoryLevel1() : getCompanyDirectoryLevel1();
    const readDirectoryLevel2 = () => typeof getDirectoryLevel2 === "function" ? getDirectoryLevel2() : getCompanyDirectoryLevel2();
    const readDirectoryLayout = () => typeof getDirectoryLayout === "function" ? getDirectoryLayout() : getCompanyDirectoryLayout();
    function restoreDirectoryBreadcrumb(readRoute, selectRoute, fallbackRoute = { page: 1 }) {
      const route = typeof readRoute === "function" ? readRoute() : null;
      selectRoute(route || fallbackRoute);
      renderWikiRoute();
    }
    function renderDirectoryTypeRoute(type) {
      ensureWikiView();
      if (type === "公司") {
        // The company page controller paints its shell synchronously before
        // awaiting remote data. Start it immediately so the previous wiki
        // home does not remain visible after the URL has already changed.
        renderCompanyDirectoryPageRoute();
        return;
      } else if (type && type !== "全部") {
        renderWikiRoute();
        deferRender(renderWikiDirectoryPageRoute);
        return;
      }
      renderWikiRoute();
    }
    function ensureWikiView() {
      if (getCurrentView() !== "wiki") switchView("wiki");
    }

    return {
      ...actions,
      selectView: (view) => {
        if (view === "wiki") selectWikiHomeRoute();
        switchView(view);
        if (view === "radar") hydrateFinancingRadarStatus();
        if (view === "us-radar") hydrateUsCompanyRadarStatus();
        if (view === "us" && typeof actions.closeUsCompanyDetail === "function") {
          actions.closeUsCompanyDetail();
          return;
        }
        render();
      },
      openWikiHome: () => {
        selectWikiHomeRoute();
        renderWikiRoute();
      },
      openWikiType: (type) => {
        if (type === "公司") selectCompanyDirectoryRoute({ page: 1 });
        else selectWikiTypeRoute(type);
        renderDirectoryTypeRoute(type);
      },
      openCompanyBreadcrumb: () => {
        restoreDirectoryBreadcrumb(
          appViewModel?.getLastCompanyDirectoryRoute,
          selectCompanyDirectoryRoute
        );
      },
      openPersonBreadcrumb: () => {
        const route = appViewModel?.getLastPersonDirectoryRoute?.() || { page: 1 };
        selectWikiTypeRoute("人物", route);
        renderWikiRoute();
        deferRender(renderWikiDirectoryPageRoute);
      },
      openUsBreadcrumb: () => {
        switchView("us");
        if (typeof actions.closeUsCompanyDetail === "function") {
          actions.closeUsCompanyDetail();
          return;
        }
        render();
      },
      openCompanyLevel1: (level1) => {
        selectCompanyDirectoryRoute({ level1, page: 1 });
        deferRender(renderCompanyDirectoryPageRoute);
      },
      openCompanyLevel2: (level2, level1 = "") => {
        selectCompanyDirectoryRoute({ level1: level1 || readDirectoryLevel1(), level2, page: 1 });
        deferRender(renderCompanyDirectoryPageRoute);
      },
      openCompanyDirectoryList: () => {
        selectCompanyDirectoryRoute({ layout: "list", page: 1 });
        deferRender(renderCompanyDirectoryPageRoute);
      },
      openPersonLevel1: (level1) => {
        selectWikiTypeRoute("人物", { level1, page: 1 });
        renderWikiRoute();
        deferRender(renderWikiDirectoryPageRoute);
      },
      openPersonLevel2: (level2, level1 = "") => {
        selectWikiTypeRoute("人物", { level1: level1 || readDirectoryLevel1(), level2, page: 1 });
        renderWikiRoute();
        deferRender(renderWikiDirectoryPageRoute);
      },
      setCompanyDirectoryLayout: (layout) => {
        selectCompanyDirectoryRoute({
          level1: readDirectoryLevel1(),
          level2: readDirectoryLevel2(),
          layout,
          page: 1
        });
        if (layout === "list") deferRender(renderCompanyDirectoryPageRoute);
        else renderWikiDirectoryRoute();
      },
      setCompanyDirectoryPage: (page) => {
        selectCompanyDirectoryRoute({
          level1: readDirectoryLevel1(),
          level2: readDirectoryLevel2(),
          layout: readDirectoryLayout(),
          page
        });
        deferRender(renderCompanyDirectoryPageRoute);
      },
      setDirectoryPage: (page) => {
        const type = getWikiDirectoryType();
        if (type === "公司") {
          selectCompanyDirectoryRoute({
            level1: readDirectoryLevel1(),
            level2: readDirectoryLevel2(),
            layout: readDirectoryLayout(),
            page
          });
        } else if (type === "人物") {
          selectWikiTypeRoute(type, {
            level1: readDirectoryLevel1(),
            level2: readDirectoryLevel2(),
            page
          });
        } else if (type) {
          const contentType = type === "行业" ? wikiDirectoryViewModel?.getTypeDirectoryRouteState?.("行业")?.contentType : "";
          selectWikiTypeRoute(type, {
            page,
            graphFilter: type === "行业" ? getResearchGraphFilter() : null,
            ...(contentType ? { contentType } : {})
          });
        }
        syncUrlState({ replace: true });
        deferRender(type === "公司" ? renderCompanyDirectoryPageRoute : renderWikiDirectoryPageRoute);
      },
      openResearchGraphFilter: (filter = {}) => {
        const contentType = wikiDirectoryViewModel?.getTypeDirectoryRouteState?.("行业")?.contentType || "";
        selectWikiTypeRoute("行业", {
          page: 1,
          graphFilter: filter,
          ...(contentType ? { contentType } : {})
        });
        renderWikiRoute();
      },
      clearResearchGraphFilter: () => {
        const contentType = wikiDirectoryViewModel?.getTypeDirectoryRouteState?.("行业")?.contentType || "";
        selectWikiTypeRoute("行业", {
          page: 1,
          graphFilter: null,
          ...(contentType ? { contentType } : {})
        });
        renderWikiRoute();
      },
      openIndustryContentType: (contentType) => {
        selectWikiTypeRoute("行业", { page: 1, contentType, graphFilter: null });
        renderWikiRoute();
        deferRender(renderWikiDirectoryPageRoute);
      },
      openTypeFilter: (type) => {
        if (type === "全部") selectWikiHomeRoute();
        else if (type === "公司") selectCompanyDirectoryRoute({ page: 1 });
        else selectWikiTypeRoute(type);
        renderDirectoryTypeRoute(type);
      },
      openEntry: (entryId, loadingEntryTitle = "") => {
        clearGlobalSearch();
        selectEntryRoute(entryId);
        deferRender(() => renderWikiEntryRoute({ loadingEntryTitle }));
      },
      openSearchResult: (entryId, loadingEntryTitle = "") => {
        clearGlobalSearch();
        selectEntryRoute(entryId);
        renderWikiEntryRoute({ loadingEntryTitle });
      },
      openOperationDraft: (draftId) => {
        const id = String(draftId || "").trim();
        if (!id) return;
        appViewModel.patchUi({ selectedDraftId: id });
        switchView("review");
        syncUrlState({ replace: true });
        render();
      },
      openUsCompanySearchResult: (companyId, loadingCompanyTitle = "") => {
        clearGlobalSearch();
        switchView("us");
        if (typeof actions.openUsCompanyDetail === "function") {
          actions.openUsCompanyDetail(companyId, { loadingCompanyTitle });
          return;
        }
        render();
      },
      selectDraft: (draftId) => {
        appViewModel.patchUi({ selectedDraftId: draftId });
        syncUrlState({ replace: true });
        render();
      },
      render: () => {
        if (getCurrentView() === "wiki" && getWikiDirectoryType() === "公司") {
          wikiDirectoryViewModel.setCompanyDirectoryPage(1);
          syncUrlState({ replace: true });
        }
        render();
      },
      resetSeedState: () => {
        appViewModel.replaceState(stateClient.resetLocalState());
        appViewModel.patchUi({
          selectedEntryId: "",
          selectedDraftId: "",
          activeType: "全部",
          wikiDirectoryType: "",
          researchGraphFilter: null
        });
        switchView("wiki");
        render();
      }
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppActionsController = api;
})(typeof window !== "undefined" ? window : globalThis);
