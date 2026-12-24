function createWikiDirectoryRoutes({
  json,
  logApi = () => {},
  entryDirectoryService = null,
  wikiDirectoryQueryService,
  contentRelationService = null,
  readWikiDirectoryState,
  readWikiDirectorySummary = null,
  readWikiDirectoryPage = null
} = {}) {
  async function handle(req, res, url) {
    if (req.method === "GET" && url.pathname === "/api/wiki-directory/summary") {
      logApi(req.method, url.pathname);
      if (typeof entryDirectoryService?.readDirectorySummary === "function") {
        return json(res, { ok: true, summary: await entryDirectoryService.readDirectorySummary() });
      }
      if (typeof readWikiDirectorySummary === "function") {
        const summary = await readWikiDirectorySummary();
        return summary?.ok === false
          ? json(res, summary, summary.status || 503)
          : json(res, { ok: true, summary });
      }
      return json(res, { ok: true, summary: wikiDirectoryQueryService.buildSummary(await readWikiDirectoryState()) });
    }
    if (req.method === "GET" && url.pathname === "/api/wiki-directory/entries") {
      logApi(req.method, url.pathname);
      const options = {
        type: url.searchParams.get("type") || "公司",
        page: url.searchParams.get("page") || 1,
        pageSize: url.searchParams.get("pageSize") || "",
        level1: url.searchParams.get("level1") || "",
        level2: url.searchParams.get("level2") || "",
        stageFilters: url.searchParams.getAll("stage"),
        categoryFilters: url.searchParams.getAll("category"),
        graphNodeType: url.searchParams.get("graphNodeType") || "",
        graphKey: url.searchParams.get("graphKey") || "",
        graphLabel: url.searchParams.get("graphLabel") || "",
        contentType: url.searchParams.get("contentType") || ""
      };
      if (typeof entryDirectoryService?.readDirectoryPage === "function") {
        const page = await entryDirectoryService.readDirectoryPage(
          await resolveRelationFilter(options, contentRelationService)
        );
        return json(res, { ok: true, page });
      }
      if (typeof readWikiDirectoryPage === "function") {
        const page = await readWikiDirectoryPage(
          await resolveRelationFilter(options, contentRelationService)
        );
        return page?.ok === false
          ? json(res, page, page.status || 503)
          : json(res, { ok: true, page });
      }
      return json(res, {
        ok: true,
        page: wikiDirectoryQueryService.queryEntries(await readWikiDirectoryState(), options)
      });
    }
    return false;
  }

  return { handle };
}

async function resolveRelationFilter(options, contentRelationService) {
  const hasGraphFilter = String(options?.type || "") === "行业"
    && Boolean(String(options.graphKey || options.graphLabel || "").trim());
  if (!hasGraphFilter) return options;
  if (!contentRelationService?.findReportEntriesByConcept) {
    return { ...options, relationEntryIds: [] };
  }
  const result = await contentRelationService.findReportEntriesByConcept({
    nodeType: options.graphNodeType,
    key: options.graphKey,
    label: options.graphLabel,
    limit: 2000
  });
  return {
    ...options,
    relationEntryIds: result?.ok ? result.entryIds || [] : []
  };
}

module.exports = { createWikiDirectoryRoutes, resolveRelationFilter };
