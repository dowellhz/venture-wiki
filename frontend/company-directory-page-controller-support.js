(function initWikiCompanyDirectoryPageControllerSupport(global) {
  function renderCompanyListLoadingHtml(ariaLabel = "公司条目列表") {
    return `
      <div class="company-list-meta"></div>
      <div class="company-list-report" role="list" aria-label="${ariaLabel}">
        <div class="loading-state" aria-busy="true">正在加载公司条目</div>
      </div>
      <nav class="company-pagination" aria-label="公司列表分页"></nav>
    `;
  }
  function isCurrentListTargets(type, targets, route = {}) {
    const label = String(targets?.report?.getAttribute("aria-label") || "");
    const matchesType = Boolean(label) && (type === "公司" ? label.includes("公司") : label.includes(type));
    if (!matchesType || type !== "行业") return matchesType;
    const activeContentType = String(
      targets?.detail?.querySelector?.("[data-industry-content-type].active")?.dataset?.industryContentType || ""
    );
    return activeContentType === String(route.contentType || "");
  }
  function createReaders({ dataService, routeService, getWikiDirectoryType, logger, createDirectoryPageState }) {
    const readCompanyPage = (options = {}) => dataService?.readCompanyPage?.(options);
    const readCompanyPageState = (options = {}) => dataService?.readCompanyPageState?.(options);
    const readTypePageState = (type = getWikiDirectoryType(), options = {}) => dataService?.readTypePageState?.(type, options);
    function readCachedRoutePageState(type, options = {}) {
      const routeState = routeService?.getRouteState?.(type);
      const page = routeState?.data?.page || routeState?.data;
      if (!page || routeState?.status === "loading") return null;
      const route = type === "公司" ? dataService?.buildCompanyRoute?.(options) : dataService?.buildTypeRoute?.(type, options);
      return createDirectoryPageState({ route, page, source: routeState?.source || "route-cache", status: "ready" });
    }
    const readCachedCompanyPageState = (options = {}) => dataService?.readCachedCompanyPageState?.(options)
      || readCachedRoutePageState("公司", options) || null;
    const readCachedTypePageState = (type = getWikiDirectoryType(), options = {}) => dataService?.readCachedTypePageState?.(type, options)
      || readCachedRoutePageState(type, options) || null;
    async function safeReadCompanyPageState(options = {}) {
      try { return await readCompanyPageState(options); }
      catch (error) {
        logger.warn("公司列表加载失败", error);
        return createDirectoryPageState?.({ status: "error", error, source: "controller" }) || { status: "error", error };
      }
    }
    async function safeReadTypePageState(type, options = {}) {
      try { return await readTypePageState(type, options); }
      catch (error) {
        logger.warn(`${type}列表加载失败`, error);
        return createDirectoryPageState?.({ status: "error", error, source: "controller" }) || { status: "error", error };
      }
    }
    return {
      readCompanyPage, readCompanyPageState, readCachedCompanyPageState,
      readTypePageState, readCachedTypePageState, safeReadCompanyPageState, safeReadTypePageState
    };
  }

  function createRenderHelpers(context = {}) {
    const {
      $,
      companyDirectoryPageView,
      syncUrlState,
      getCurrentView,
      getSelectedEntryId,
      renderWikiRoute,
      hasSubmittedSearch,
      renderGlobalSearchMain,
      getWikiDirectoryType,
      renderTypeDirectory,
      renderWikiHomeDirectory,
      companyDirectoryPageDataService,
      readCachedCompanyPageState,
      readCachedTypePageState,
      getDirectoryPageSize,
      companyDirectoryPageSize,
      logger
    } = context;

    function renderDirectoryRoute(options = {}) {
      syncUrlState({ replace: true });
      if (getCurrentView() !== "wiki" || getSelectedEntryId()) {
        renderWikiRoute();
        return false;
      }
      if (!companyDirectoryPageView?.getListPageTargets && !$("#entryDetail")) {
        renderWikiRoute();
        return false;
      }
      const rendered = companyDirectoryPageView?.renderDirectoryMain?.(
        hasSubmittedSearch()
          ? renderGlobalSearchMain()
          : renderCurrentDirectory(options)
      );
      if (!rendered) {
        renderWikiRoute();
        return false;
      }
      companyDirectoryPageView?.clearTrace?.();
      return true;
    }

    function renderLocalDirectoryPageFragment(type) {
      const targets = getListPageTargets();
      if (!targets) return renderDirectoryRoute();
      const next = renderListPageFragment(renderTypeDirectory(type));
      if (!next) return renderDirectoryRoute();
      return companyDirectoryPageView?.replaceListPage?.(targets, next) || false;
    }

    function renderCompanyPageLoadError(error) {
      logger.warn("公司列表加载失败", error);
      return companyDirectoryPageView?.renderCompanyPageLoadErrorFragment?.() || null;
    }

    function replaceCurrentListPageWithError(error) {
      const targets = getListPageTargets();
      const next = renderCompanyPageLoadError(error);
      if (!targets || !next) return false;
      try {
        return companyDirectoryPageView?.replaceListPage?.(targets, next) || false;
      } catch (replaceError) {
        logger.warn("公司列表错误态渲染失败", replaceError);
        return false;
      }
    }

    function renderCompanyPageFragment(page, ariaLabel) {
      return companyDirectoryPageView?.renderCompanyPageFragment?.(page, ariaLabel) || null;
    }

    function renderCompanyPageStateFragment(state, ariaLabel) {
      if (state?.error || state?.status === "error") {
        return renderCompanyPageLoadError(state?.error || new Error("公司列表加载失败"));
      }
      if (!state?.page) {
        return renderListPageFragment(renderCompanyListLoadingHtml(ariaLabel));
      }
      return renderCompanyPageFragment(state.page, ariaLabel);
    }

    function renderListPageFragment(html) {
      return companyDirectoryPageView?.renderListPageFragment?.(html) || null;
    }

    function renderCurrentDirectory(options = {}) {
      const type = getWikiDirectoryType();
      if (!type) return renderWikiHomeDirectory();
      if (type === "公司") {
        return renderTypeDirectory(type, {
          companyPageState: options.companyPageState
            || readCachedCompanyPageState({ pageSize: companyDirectoryPageSize })
        });
      }
      const pageSize = getDirectoryPageSize(type);
      return renderTypeDirectory(type, {
        typePageState: options.typePageState
          || companyDirectoryPageDataService?.readInitialTypePageState?.(type, { pageSize })
          || readCachedTypePageState(type, { pageSize })
      });
    }

    function renderInitialPageShell(type, targets, options = {}) {
      if (hasSubmittedSearch()) return targets;
      if (!targets || !isCurrentListTargets(type, targets, options.route)) {
        renderDirectoryRoute(type === "公司"
          ? { companyPageState: options.companyPageState || null }
          : { typePageState: options.typePageState || null });
        return getListPageTargets();
      }
      const label = targets.report?.getAttribute("aria-label")
        || (type === "公司" ? "公司条目列表" : `${type}列表`);
      const next = renderInitialListFragment(type, label, options);
      if (!next) return targets;
      try {
        return companyDirectoryPageView?.replaceListPage?.(targets, next)
          ? (getListPageTargets() || targets)
          : targets;
      } catch (error) {
        logger.warn(`${type}列表加载态渲染失败`, error);
        return targets;
      }
    }

    function renderInitialListFragment(type, label, options = {}) {
      return type === "公司"
        ? renderCompanyPageStateFragment(options.companyPageState || null, label)
        : renderListPageFragment(renderTypeDirectory(type, {
            typePageState: options.typePageState || null
          }));
    }

    function getListPageTargets() {
      return companyDirectoryPageView?.getListPageTargets?.() || null;
    }

    function needsCompanyListHydration(companyDirectoryRouteService) {
      if (!companyDirectoryRouteService?.isCompanyDirectoryListRoute?.()) return false;
      const targets = getListPageTargets();
      if (!targets) return true;
      const text = [
        targets.meta?.textContent || "",
        targets.report?.textContent || ""
      ].join(" ");
      return /正在加载/.test(text);
    }

    return {
      getListPageTargets,
      needsCompanyListHydration,
      renderCompanyPageFragment,
      renderCompanyPageLoadError,
      renderCompanyPageStateFragment,
      renderDirectoryRoute,
      renderInitialPageShell,
      renderListPageFragment,
      renderLocalDirectoryPageFragment,
      replaceCurrentListPageWithError
    };
  }

  const api = {
    renderCompanyListLoadingHtml,
    isCurrentListTargets,
    createReaders,
    createRenderHelpers
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiCompanyDirectoryPageControllerSupport = api;
})(typeof window !== "undefined" ? window : globalThis);
