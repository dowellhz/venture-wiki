(function initWikiCompanyDirectoryPageRouteActions(global) {
  function create(context = {}) {
    const {
      companyDirectoryPageDataService,
      companyDirectoryRouteService,
      companyDirectoryPageView,
      getCurrentView,
      getSelectedEntryId,
      getWikiDirectoryType,
      hasSubmittedSearch,
      syncUrlState,
      renderTypeDirectory,
      readCachedCompanyPageState,
      readCachedTypePageState,
      safeReadCompanyPageState,
      safeReadTypePageState,
      getDirectoryPageSize,
      companyDirectoryPageSize,
      logger = { warn: () => {} },
      helpers
    } = context;

    async function renderCompanyPageRoute() {
      syncUrlState({ replace: true });
      if (
        getCurrentView() !== "wiki"
        || getSelectedEntryId()
        || getWikiDirectoryType() !== "公司"
      ) {
        return helpers.renderDirectoryRoute({ skipCompanyListFill: true });
      }
      if (!companyDirectoryRouteService?.isCompanyDirectoryListRoute?.()) {
        return helpers.renderLocalDirectoryPageFragment("公司");
      }
      const cachedState = (
        helpers.needsCompanyListHydration(companyDirectoryRouteService)
          ? companyDirectoryPageDataService?.readInitialCompanyPageState?.({
              pageSize: companyDirectoryPageSize
            })
          : null
      ) || readCachedCompanyPageState({ pageSize: companyDirectoryPageSize });
      const requestKey = companyDirectoryRouteService?.beginRouteRequest?.("公司", {
        hasCachedPage: Boolean(cachedState?.page),
        cachedPage: cachedState?.page || undefined
      });
      let targets = helpers.getListPageTargets();
      targets = helpers.renderInitialPageShell("公司", targets, {
        companyPageState: cachedState
      });
      const state = cachedState?.page && cachedState.source === "cache"
        ? cachedState
        : await safeReadCompanyPageState({
            pageSize: companyDirectoryPageSize,
            preferCache: false
          });
      if (!companyDirectoryRouteService?.isCurrentRouteRequest?.(requestKey)) return false;
      companyDirectoryRouteService?.completeRouteRequest?.(requestKey, state);
      if (!targets) return helpers.renderDirectoryRoute({ companyPageState: state });
      const next = helpers.renderCompanyPageStateFragment(
        state,
        targets.report.getAttribute("aria-label") || "公司条目列表"
      );
      if (!next) return helpers.renderDirectoryRoute({ companyPageState: state });
      try {
        const rendered = companyDirectoryPageView?.replaceListPage?.(targets, next) || false;
        if (rendered && state?.page) {
          companyDirectoryPageDataService?.prefetchCompanyNeighborPages?.(
            state.page,
            { pageSize: companyDirectoryPageSize }
          )?.catch?.((error) => logger.warn?.("Company directory neighbor prefetch failed", error));
        }
        return rendered;
      } catch (error) {
        return helpers.replaceCurrentListPageWithError(error);
      }
    }

    async function renderTypePageRoute(type = getWikiDirectoryType()) {
      const normalizedType = String(type || "").trim();
      if (!normalizedType || normalizedType === "公司") {
        return helpers.renderLocalDirectoryPageFragment(normalizedType || "公司");
      }
      const pageSize = getDirectoryPageSize(normalizedType);
      syncUrlState({ replace: true });
      if (getCurrentView() !== "wiki" || getSelectedEntryId() || hasSubmittedSearch()) {
        return helpers.renderDirectoryRoute();
      }
      const route = companyDirectoryPageDataService?.buildTypeRoute?.(
        normalizedType,
        { pageSize }
      ) || {};
      const cachedState = companyDirectoryPageDataService
        ?.readInitialTypePageState?.(normalizedType, { pageSize })
        || readCachedTypePageState(normalizedType, { pageSize });
      const requestKey = companyDirectoryRouteService?.beginRouteRequest?.(
        normalizedType,
        {
          hasCachedPage: Boolean(cachedState?.page),
          cachedPage: cachedState?.page || undefined
        }
      );
      let targets = helpers.getListPageTargets();
      targets = helpers.renderInitialPageShell(normalizedType, targets, {
        typePageState: cachedState,
        route
      });
      const state = cachedState?.page && cachedState.source === "cache"
        ? cachedState
        : await safeReadTypePageState(normalizedType, { pageSize, preferCache: false });
      if (!companyDirectoryRouteService?.isCurrentRouteRequest?.(requestKey)) return false;
      companyDirectoryRouteService?.completeRouteRequest?.(requestKey, state);
      if (!targets) return helpers.renderDirectoryRoute({ typePageState: state });
      const next = helpers.renderListPageFragment(
        renderTypeDirectory(normalizedType, { typePageState: state })
      );
      if (!next) return helpers.renderDirectoryRoute({ typePageState: state });
      const rendered = companyDirectoryPageView?.replaceListPage?.(
        helpers.getListPageTargets() || targets,
        next
      ) || false;
      if (rendered && normalizedType === "行业") {
        companyDirectoryPageView?.updateIndustryContentTypeCounts?.(
          state?.page?.contentTypeCounts
        );
      }
      return rendered;
    }

    function renderDirectoryPageRoute() {
      syncUrlState({ replace: true });
      if (getCurrentView() !== "wiki" || getSelectedEntryId() || hasSubmittedSearch()) {
        return helpers.renderDirectoryRoute();
      }
      const type = getWikiDirectoryType();
      if (type === "公司") return renderCompanyPageRoute();
      if (!type) return helpers.renderDirectoryRoute();
      if (companyDirectoryRouteService?.isGenericTypeListRoute?.()) {
        return renderTypePageRoute(type);
      }
      return helpers.renderLocalDirectoryPageFragment(type);
    }

    return {
      renderCompanyPageRoute,
      renderDirectoryPageRoute,
      renderTypePageRoute
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiCompanyDirectoryPageRouteActions = api;
})(typeof window !== "undefined" ? window : globalThis);
