(function initWikiEntryRelationController(global) {
  const resourceApi = typeof require === "function"
    ? require("./async-resource-state.js")
    : global.WikiAsyncResourceState;

  function create(deps = {}) {
    const {
      apiBase = "",
      apiClient = null,
      getCurrentView = () => "",
      getSelectedEntryId = () => "",
      getSelectedUsCompanyId = () => "",
      renderEntryDetail = () => {},
      documentRef = global.document,
      logger = global.console,
      viewModel = global.WikiEntryRelationViewModel?.create?.(),
      view = global.WikiEntryRelationView?.create?.({
        escapeHtml: deps.escapeHtml
      }),
      industryCompanyMapView = global.WikiIndustryCompanyMapView?.create?.({ escapeHtml: deps.escapeHtml }),
      similarityViewModel = global.WikiCompanySimilarityViewModel?.create?.(),
      similarityView = global.WikiCompanySimilarityView?.create?.({
        escapeHtml: deps.escapeHtml
      })
    } = deps;
    const resources = resourceApi?.createResourceStore?.() || fallbackStore();

    function renderEntryRelations(entry) {
      if (!apiBase || !apiClient?.requestJson) return "";
      const status = ensureHydrated(entry);
      const relations = renderRelations(entry, status);
      const industryCompanies = status === "loaded"
        ? industryCompanyMapView?.render?.(entry, resources.get(resourceKey(entry)).data || {}) || ""
        : "";
      return `${industryCompanies}${relations}${renderRecommendations(entry)}${renderSimilarCompanies(entry)}`;
    }

    function renderRelations(entry, status) {
      const resource = resources.get(resourceKey(entry));
      return view?.render?.(entry, {
        status,
        payload: resource.data,
        error: resource.error,
        groups: viewModel?.buildGroups?.(resource.data || {}, {
          excludeCompanyTargets: entry?.type === "行业"
        }) || []
      }) || "";
    }

    function ensureHydrated(entry) {
      const id = String(entry?.id || "").trim();
      if (!id || !apiBase || !apiClient?.requestJson) return "idle";
      const key = resourceKey(entry);
      const resource = resources.get(key);
      if (resource.status === "loading") return "loading";
      if (resource.status === "ready" || resource.status === "stale") return "loaded";
      if (resource.status === "error") return "error";
      hydrate(id, { refType: relationRefType(entry), entry });
      return "loading";
    }

    function renderSimilarCompanies(entry) {
      if (!supportsCompanySimilarity(entry)) return "";
      const key = similarityResourceKey(entry);
      const resource = resources.get(key);
      if (resource.status === "idle") hydrateSimilarity(entry);
      const similarityState = similarityViewModel?.normalizeState?.(resource.data || {}) || {
        items: similarityViewModel?.normalizeItems?.(resource.data || {}) || [],
        recommendationStatus: "",
        missingFields: []
      };
      return similarityView?.render?.(entry, {
        status: resource.status,
        error: resource.error,
        ...similarityState
      }) || "";
    }

    function renderRecommendations(entry) {
      const recommendationType = contentRecommendationType(entry);
      if (!recommendationType) return "";
      const key = recommendationResourceKey(entry);
      const resource = resources.get(key);
      if (resource.status === "idle") hydrateRecommendations(entry, { recommendationType });
      return view?.renderRecommendations?.(entry, {
        status: resource.status,
        payload: resource.data,
        error: resource.error,
        group: viewModel?.buildRecommendationGroup?.(resource.data || {})
      }) || "";
    }

    async function hydrate(entryId, options = {}) {
      const id = String(entryId || "").trim();
      if (!id) return;
      const refType = String(options.refType || "wiki_entry").trim();
      const key = `${refType}:${id}`;
      if (options.force) resources.reset(key);
      if (resources.get(key).status === "loading") return;
      const request = resources.begin(key, { source: "content-relations" });
      try {
        const payload = await apiClient.requestJson(`/api/content-relations/entity?refType=${encodeURIComponent(refType)}&refId=${encodeURIComponent(id)}&limit=100`);
        if (!payload?.ok) throw new Error(payload?.error || "Content relations load failed");
        if (!resources.isCurrent(key, request.requestId)) return;
        resources.resolve(key, payload, { requestId: request.requestId, source: "content-relations" });
      } catch (error) {
        if (!resources.isCurrent(key, request.requestId)) return;
        resources.reject(key, error, { requestId: request.requestId, source: "content-relations" });
        logger?.warn?.("内容关系加载失败", error);
      }
      replaceRenderedRelations(options.entry);
      if (isCurrentEntry(id)) renderEntryDetail();
    }

    async function hydrateSimilarity(entryOrId, options = {}) {
      const entry = entryOrId && typeof entryOrId === "object"
        ? entryOrId
        : { id: entryOrId, type: "公司" };
      const id = String(entry?.id || "").trim();
      if (!id) return;
      const refType = String(options.refType || relationRefType(entry)).trim();
      const key = `company_similarity:${refType}:${id}`;
      if (options.force) resources.reset(key);
      if (resources.get(key).status === "loading") return;
      const request = resources.begin(key, { source: "company-similarity" });
      try {
        const payload = await apiClient.requestJson(`/api/company-similarity?entryId=${encodeURIComponent(id)}&refType=${encodeURIComponent(refType)}&limit=10`);
        if (!payload?.ok) throw new Error(payload?.error || "Company similarity load failed");
        if (!resources.isCurrent(key, request.requestId)) return;
        resources.resolve(key, payload, { requestId: request.requestId, source: "company-similarity" });
      } catch (error) {
        if (!resources.isCurrent(key, request.requestId)) return;
        resources.reject(key, error, { requestId: request.requestId, source: "company-similarity" });
        logger?.warn?.("相似公司加载失败", error);
      }
      if (isCurrentEntry(id)) renderEntryDetail();
    }

    async function hydrateRecommendations(entry = {}, options = {}) {
      const id = String(entry?.id || "").trim();
      const recommendationType = options.recommendationType || contentRecommendationType(entry);
      if (!id || !recommendationType) return;
      const key = recommendationResourceKey(entry);
      if (options.force) resources.reset(key);
      if (resources.get(key).status === "loading") return;
      const request = resources.begin(key, { source: "content-recommendations" });
      try {
        const payload = await apiClient.requestJson(`/api/content-relations/recommendations?type=${encodeURIComponent(recommendationType)}&refType=wiki_entry&refId=${encodeURIComponent(id)}&limit=10`);
        if (!payload?.ok) throw new Error(payload?.error || "Content recommendations load failed");
        if (!resources.isCurrent(key, request.requestId)) return;
        resources.resolve(key, payload, { requestId: request.requestId, source: "content-recommendations" });
      } catch (error) {
        if (!resources.isCurrent(key, request.requestId)) return;
        resources.reject(key, error, { requestId: request.requestId, source: "content-recommendations" });
        logger?.warn?.("推荐阅读加载失败", error);
      }
      if (isCurrentEntry(id)) renderEntryDetail();
    }

    function refresh(entry = {}) {
      const id = String(entry?.id || "").trim();
      if (!id) return Promise.resolve();
      return hydrate(id, {
        force: true,
        refType: relationRefType(entry),
        entry
      });
    }

    function isCurrentEntry(entryId = "") {
      const id = String(entryId || "").trim();
      const currentView = getCurrentView();
      if (currentView === "wiki") return getSelectedEntryId() === id;
      if (currentView === "us") return getSelectedUsCompanyId() === id;
      return false;
    }

    function replaceRenderedRelations(entry = {}) {
      const id = String(entry?.id || "").trim();
      const section = documentRef?.querySelector?.("#entry-relations");
      if (!id || !section || String(section.dataset?.entryId || "") !== id) return false;
      const resource = resources.get(resourceKey(entry));
      section.outerHTML = renderRelations(entry, resource.status);
      return true;
    }

    return {
      hydrate,
      hydrateRecommendations,
      hydrateSimilarity,
      refresh,
      renderEntryRelations,
      getSimilarityReferences: (entry = {}) => {
        const data = resources.get(similarityResourceKey(entry)).data;
        return Array.isArray(data?.references) ? data.references : [];
      },
      getResource: (entryId, refType = "wiki_entry") => resources.get(`${refType}:${entryId}`)
    };
  }

  function relationRefType(entry = {}) {
    return entry.usCompanyNative || entry.__usCompanyEntryLike || entry.usCompanyStorageVersion >= 2 || entry.type === "US公司"
      ? "us_company"
      : "wiki_entry";
  }

  function supportsCompanySimilarity(entry = {}) {
    return entry.type === "公司" || entry.type === "US公司";
  }

  function resourceKey(entry = {}) {
    return `${relationRefType(entry)}:${String(entry.id || "").trim()}`;
  }

  function similarityResourceKey(entry = {}) {
    return `company_similarity:${relationRefType(entry)}:${String(entry.id || "").trim()}`;
  }

  function contentRecommendationType(entry = {}) {
    if (relationRefType(entry) !== "wiki_entry") return "";
    if (entry.type === "公司") return "company_related_research";
    if (entry.type === "行业") return "report_further_reading";
    if (entry.type === "速递") return "funding_brief_related";
    return "";
  }

  function recommendationResourceKey(entry = {}) {
    return `content_recommendation:${contentRecommendationType(entry)}:${String(entry.id || "").trim()}`;
  }

  function fallbackStore() {
    const values = new Map();
    return {
      get: (key) => values.get(key) || { status: "idle", data: null, error: null },
      begin: (key) => {
        const value = { status: "loading", data: null, error: null, requestId: key };
        values.set(key, value);
        return value;
      },
      resolve: (key, data) => values.set(key, { status: "ready", data, error: null }),
      reject: (key, error) => values.set(key, { status: "error", data: null, error }),
      reset: (key) => values.delete(key),
      isCurrent: () => true
    };
  }

  const api = {
    contentRecommendationType,
    create,
    recommendationResourceKey,
    relationRefType,
    resourceKey,
    similarityResourceKey,
    supportsCompanySimilarity
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryRelationController = api;
})(typeof window !== "undefined" ? window : globalThis);
