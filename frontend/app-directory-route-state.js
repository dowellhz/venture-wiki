(function initWikiAppDirectoryRouteState(root) {
  function normalizeDirectoryPage(value) {
    return Math.max(1, Number.parseInt(value, 10) || 1);
  }

  function directoryLevel1(currentUi = {}) {
    return currentUi.directoryLevel1 ?? currentUi.companyDirectoryLevel1 ?? "";
  }

  function directoryLevel2(currentUi = {}) {
    return currentUi.directoryLevel2 ?? currentUi.companyDirectoryLevel2 ?? "";
  }

  function directoryLayout(currentUi = {}) {
    return (currentUi.directoryLayout ?? currentUi.companyDirectoryLayout) === "cards" ? "cards" : "list";
  }

  function directoryPage(currentUi = {}) {
    return normalizeDirectoryPage(currentUi.directoryPage ?? currentUi.companyDirectoryPage);
  }

  function directoryRoutePatch({ level1, level2, layout, page } = {}) {
    const patch = {};
    if (level1 !== undefined) {
      patch.directoryLevel1 = level1 || "";
      patch.companyDirectoryLevel1 = patch.directoryLevel1;
    }
    if (level2 !== undefined) {
      patch.directoryLevel2 = level2 || "";
      patch.companyDirectoryLevel2 = patch.directoryLevel2;
    }
    if (layout !== undefined) {
      patch.directoryLayout = layout === "cards" ? "cards" : "list";
      patch.companyDirectoryLayout = patch.directoryLayout;
    }
    if (page !== undefined) {
      patch.directoryPage = normalizeDirectoryPage(page);
      patch.companyDirectoryPage = patch.directoryPage;
    }
    return patch;
  }

  function normalizeDirectoryUiAliases(nextUi = {}) {
    const normalized = { ...nextUi };
    const hasLevel1 = hasOwn(normalized, "directoryLevel1") || hasOwn(normalized, "companyDirectoryLevel1");
    const hasLevel2 = hasOwn(normalized, "directoryLevel2") || hasOwn(normalized, "companyDirectoryLevel2");
    const hasLayout = hasOwn(normalized, "directoryLayout") || hasOwn(normalized, "companyDirectoryLayout");
    const hasPage = hasOwn(normalized, "directoryPage") || hasOwn(normalized, "companyDirectoryPage");
    return {
      ...normalized,
      ...(hasLevel1 ? directoryRoutePatch({ level1: directoryLevel1(normalized) }) : {}),
      ...(hasLevel2 ? directoryRoutePatch({ level2: directoryLevel2(normalized) }) : {}),
      ...(hasLayout ? directoryRoutePatch({ layout: directoryLayout(normalized) }) : {}),
      ...(hasPage ? directoryRoutePatch({ page: directoryPage(normalized) }) : {})
    };
  }

  function currentCompanyDirectoryRoute(currentUi = {}) {
    return {
      level1: directoryLevel1(currentUi),
      level2: directoryLevel2(currentUi),
      layout: directoryLayout(currentUi),
      page: directoryPage(currentUi)
    };
  }

  function normalizeStoredDirectoryRoute(route = {}) {
    return {
      ...directoryRoutePatch({
        level1: route.level1,
        level2: route.level2,
        layout: route.layout,
        page: route.page
      })
    };
  }

  function getLastDirectoryRoute(currentUi = {}, key, normalizeRoute) {
    const route = currentUi[key];
    if (!route || typeof route !== "object") return null;
    return normalizeRoute(normalizeStoredDirectoryRoute(route));
  }

  function currentPersonDirectoryRoute(currentUi = {}) {
    return {
      level1: directoryLevel1(currentUi),
      level2: directoryLevel2(currentUi),
      page: directoryPage(currentUi)
    };
  }

  function hasOwn(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
  }

  const api = {
    normalizeDirectoryPage,
    directoryLevel1,
    directoryLevel2,
    directoryLayout,
    directoryPage,
    directoryRoutePatch,
    normalizeDirectoryUiAliases,
    currentCompanyDirectoryRoute,
    normalizeStoredDirectoryRoute,
    getLastDirectoryRoute,
    currentPersonDirectoryRoute
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.WikiAppDirectoryRouteState = api;
})(typeof window !== "undefined" ? window : globalThis);
