function createResearchGraphRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  researchGraphService,
  contentRelationService
} = {}) {
  async function handle(req, res, url, context = {}) {
    const currentUser = context.currentUser || {};
    if (req.method === "GET" && url.pathname === "/api/research-graph/report") {
      logApi(req.method, url.pathname);
      if (contentRelationService?.getEntityGraph) {
        const graph = await contentRelationService.getEntityGraph({
          refType: "wiki_entry",
          refId: url.searchParams.get("entryId"),
          depth: url.searchParams.get("depth") || 1,
          nodeLimit: url.searchParams.get("nodeLimit") || 50,
          edgeLimit: url.searchParams.get("edgeLimit") || 100,
          includeEvidenceDetails: false
        });
        if (graph?.ok && graph.edges?.length) {
          await json(res, { ...graph, adapter: "content_relation" });
          return true;
        }
      }
      if (!researchGraphService?.getReportGraph) {
        await json(res, { ok: false, error: "研究图谱服务未启用", nodes: [], edges: [] }, 503);
        return true;
      }
      await json(res, await researchGraphService.getReportGraph(url.searchParams.get("entryId"), {
        depth: url.searchParams.get("depth") || 1
      }));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/research-graph/industry") {
      logApi(req.method, url.pathname);
      if (!researchGraphService?.getIndustryReportGraph) {
        await json(res, { ok: false, error: "研究图谱服务未启用", nodes: [], edges: [] }, 503);
        return true;
      }
      await json(res, await researchGraphService.getIndustryReportGraph({
        limit: url.searchParams.get("limit") || 80,
        edgeLimit: url.searchParams.get("edgeLimit") || 160
      }));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/research-graph/knowledge-candidates") {
      logApi(req.method, url.pathname);
      if (!researchGraphService?.getKnowledgeRelationCandidates) {
        await json(res, { ok: false, error: "研究图谱服务未启用", candidates: [] }, 503);
        return true;
      }
      await json(res, await researchGraphService.getKnowledgeRelationCandidates({
        limit: url.searchParams.get("limit") || 24
      }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/research-graph/knowledge-candidates/confirm") {
      logApi(req.method, url.pathname);
      if (!researchGraphService?.confirmKnowledgeRelationCandidate) {
        await json(res, { ok: false, error: "研究图谱服务未启用" }, 503);
        return true;
      }
      const payload = await readBodyJson(req);
      await json(res, await researchGraphService.confirmKnowledgeRelationCandidate(payload.candidate || payload, {
        actor: payload.actor || currentUser.username || "当前用户"
      }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/research-graph/knowledge-candidates/ignore") {
      logApi(req.method, url.pathname);
      if (!researchGraphService?.ignoreKnowledgeRelationCandidate) {
        await json(res, { ok: false, error: "研究图谱服务未启用" }, 503);
        return true;
      }
      const payload = await readBodyJson(req);
      await json(res, await researchGraphService.ignoreKnowledgeRelationCandidate(payload.candidate || payload, {
        actor: payload.actor || currentUser.username || "当前用户"
      }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/research-graph/rebuild") {
      logApi(req.method, url.pathname);
      if (!researchGraphService?.rebuildReportGraph) {
        await json(res, { ok: false, error: "研究图谱服务未启用" }, 503);
        return true;
      }
      const payload = await readBodyJson(req);
      await json(res, await researchGraphService.rebuildReportGraph(payload.entryId, {
        actor: payload.actor || currentUser.username || "当前用户"
      }));
      return true;
    }
    return false;
  }

  return { handle };
}

module.exports = { createResearchGraphRoutes };
