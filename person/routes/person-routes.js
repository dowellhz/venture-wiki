function createPersonRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  personEnrichmentService
} = {}) {
  async function handle(req, res, url) {
    const match = url.pathname.match(/^\/api\/persons\/([^/]+)(?:\/(.+))?$/);
    if (!match) return false;
    const entryId = decodeURIComponent(match[1] || "");
    const action = match[2] || "";
    logApi(req.method, url.pathname);
    if (req.method === "POST" && action === "enrichment-jobs") {
      return json(res, await personEnrichmentService.createEnrichmentJob({
        ...(await readBodyJson(req)),
        entryId
      }));
    }
    if (req.method === "GET" && action === "enrichment-jobs") {
      return json(res, await personEnrichmentService.listEnrichmentJobs(entryId));
    }
    if (req.method === "POST" && action === "facts") {
      return json(res, await personEnrichmentService.addFact({
        ...(await readBodyJson(req)),
        entryId
      }));
    }
    const factAction = action.match(/^facts\/([^/]+)\/(accept|reject)$/);
    if (req.method === "POST" && factAction) {
      const payload = { ...(await readBodyJson(req)), entryId, factId: decodeURIComponent(factAction[1]) };
      return json(res, factAction[2] === "accept"
        ? await personEnrichmentService.acceptFact(payload)
        : await personEnrichmentService.rejectFact(payload));
    }
    const factPatch = action.match(/^facts\/([^/]+)$/);
    if (req.method === "PATCH" && factPatch) {
      return json(res, await personEnrichmentService.updateFact({
        ...(await readBodyJson(req)),
        entryId,
        factId: decodeURIComponent(factPatch[1])
      }));
    }
    if (req.method === "POST" && action === "facts/merge") {
      return json(res, await personEnrichmentService.mergeFacts({
        ...(await readBodyJson(req)),
        entryId
      }));
    }
    if (req.method === "POST" && action === "evidence") {
      return json(res, await personEnrichmentService.addEvidence({
        ...(await readBodyJson(req)),
        entryId
      }));
    }
    if (req.method === "GET" && action === "evidence") {
      return json(res, await personEnrichmentService.listEvidence(entryId));
    }
    return json(res, { ok: false, error: "Unsupported person route" }, 404);
  }

  return { handle };
}

module.exports = {
  createPersonRoutes
};
