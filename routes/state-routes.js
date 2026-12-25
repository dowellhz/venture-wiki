function createStateRoutes({
  json,
  logApi = () => {},
  readClientStateCore,
  attachReviewState = async (state) => state,
  buildCoreClientStateViewModel,
  buildCoreDirectoryPages = null,
  readWikiDirectorySummary = null,
  resetAll,
  materialArchive
} = {}) {
  async function handle(req, res, url) {
    if (req.method === "GET" && url.pathname === "/api/state/core") {
      logApi(req.method, url.pathname);
      if (!readClientStateCore) return json(res, { ok: false, error: "lightweight core state reader unavailable" }, 503);
      const [state, directorySummary] = await Promise.all([
        readClientStateCore(),
        typeof readWikiDirectorySummary === "function" ? readWikiDirectorySummary() : null
      ]);
      const clientState = buildCoreClientStateViewModel(state);
      applyDirectorySummary(clientState, directorySummary);
      if (url.searchParams.get("scope") !== "workspace" && typeof buildCoreDirectoryPages === "function") {
        clientState.directoryPages = await buildCoreDirectoryPages(state);
      }
      return json(res, { state: await attachReviewState(clientState) });
    }
    if (req.method === "POST" && url.pathname === "/api/state/reset") {
      logApi(req.method, url.pathname);
      const emptyState = await resetAll();
      await materialArchive.resetArchive();
      return json(res, { ok: true, state: emptyState });
    }
    return false;
  }

  return { handle };
}

function applyDirectorySummary(clientState = {}, summary = null) {
  if (!summary || typeof summary !== "object") return clientState;
  const byType = summary.counts && typeof summary.counts === "object" ? summary.counts : {};
  clientState.counts = {
    ...(clientState.counts || {}),
    entries: Object.values(byType).reduce((total, value) => total + (Number(value) || 0), 0),
    byType
  };
  if (Array.isArray(summary.companyTaxonomy)) clientState.companyTaxonomy = summary.companyTaxonomy;
  return clientState;
}

module.exports = { createStateRoutes, applyDirectorySummary };
