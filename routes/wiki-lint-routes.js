const { PERMISSIONS } = require("../auth/permission-service.js");
const { Result } = require("../shared/result.js");
const { normalizeWikiLintStatus } = require("../quality/wiki-lint-http-service-adapter.js");
const { createRoutePermissionGuard } = require("./route-permission-guard.js");

function createWikiLintRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  wikiLintService,
  enqueuePersistedJob,
  readClientStateForResponse = async () => ({}),
  permissionService
} = {}) {
  const permissionGuard = createRoutePermissionGuard({ permissionService, json });

  async function handle(req, res, url, context = {}) {
    const requiredPermission = wikiLintPermission(req, url);
    if (requiredPermission && await permissionGuard.denyUnless(res, context.currentUser || {}, requiredPermission)) return true;
    if (req.method === "GET" && url.pathname === "/api/wiki-lint/status") {
      logApi(req.method, url.pathname);
      await json(res, await readWikiLintStatus(url.searchParams));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/wiki-lint/fact-audit/review") {
      const result = await wikiLintService.reviewFactAuditFinding(await readBodyJson(req), {
        actor: context.currentUser?.username || context.currentUser?.id || ""
      });
      await json(res, result);
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/wiki-lint/run") {
      logApi(req.method, url.pathname);
      await json(res, await wikiLintService.runLint(await readBodyJson(req)));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/wiki-lint/apply") {
      logApi(req.method, url.pathname);
      const result = await wikiLintService.applyFinding(await readBodyJson(req));
      if (result.ok) {
        result.lint = await wikiLintService.runLint({ actor: "wiki.lint.apply" });
        result.state = await readClientStateForResponse();
      }
      await json(res, result);
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/wiki-lint/remediation/apply") {
      logApi(req.method, url.pathname);
      const result = await wikiLintService.applyRemediationPatch(await readBodyJson(req));
      if (result.ok) {
        if (result.execution?.targetId) result.lint = await wikiLintService.runLint({ actor: "wiki.lint.remediation.apply", aiReview: false, remediate: false,
          entryIds: [result.execution.targetId] });
        result.state = await readClientStateForResponse();
      }
      await json(res, result);
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/wiki-lint/remediation/prepare") {
      logApi(req.method, url.pathname);
      await json(res, await wikiLintService.prepareRemediationPatch(await readBodyJson(req)));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/wiki-lint/config") {
      logApi(req.method, url.pathname);
      await json(res, await wikiLintService.updateConfig(await readBodyJson(req)));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/wiki-lint/research") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      if (typeof enqueuePersistedJob !== "function") {
        await json(res, Result.fail("Wiki Lint research queue unavailable", {
          retryable: true,
          unavailable: true
        }));
        return true;
      }
      const jobId = String(payload.jobId || "").trim()
        || `job_wiki_lint_research_${Date.now().toString(36)}`;
      await json(res, await enqueuePersistedJob(jobId, {
        type: "wiki-lint-research",
        payload: { ...payload, jobId }
      }));
      return true;
    }
    return false;
  }

  async function readWikiLintStatus(searchParams = new URLSearchParams()) {
    const options = readWikiLintStatusOptions(searchParams);
    if (typeof wikiLintService?.readStatus === "function") {
      return wikiLintService.readStatus({
        ...options,
        ...(searchParams.has("auditAfterEntryId") ? {
          auditAfterEntryId: searchParams.get("auditAfterEntryId") || ""
        } : {}),
        ...(searchParams.has("auditLimit") ? { auditLimit: searchParams.get("auditLimit") } : {}),
        ...(searchParams.has("repairAfterFindingId") ? {
          repairAfterFindingId: searchParams.get("repairAfterFindingId") || ""
        } : {}),
        ...(searchParams.has("repairLimit") ? { repairLimit: searchParams.get("repairLimit") } : {})
      });
    }
    return Result.fail("Wiki Lint status capability unavailable", {
      unavailable: true,
      retryable: true
    });
  }

  return { handle, readWikiLintStatus };
}

function wikiLintPermission(req = {}, url = {}) {
  if (req.method === "GET" && url.pathname === "/api/wiki-lint/status") return PERMISSIONS.DATA_REPAIR_READ;
  if (req.method === "POST" && String(url.pathname || "").startsWith("/api/wiki-lint/")) {
    return PERMISSIONS.DATA_REPAIR_MANAGE;
  }
  return "";
}

function readWikiLintStatusOptions(searchParams = new URLSearchParams()) {
  return {
    findingsLimit: readBoundedPositiveInt(searchParams.get("findingsLimit") || searchParams.get("limit"), 50, 500),
    findingsOffset: Math.max(0, Number(searchParams.get("findingsOffset") || searchParams.get("offset") || 0) || 0),
    executionsLimit: readBoundedPositiveInt(searchParams.get("executionsLimit"), 20, 200),
    runsLimit: readBoundedPositiveInt(searchParams.get("runsLimit"), 20, 100)
  };
}

function readBoundedPositiveInt(value, fallback, max = 1000) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(1, Math.min(max, Math.floor(parsed)));
}

module.exports = {
  createWikiLintRoutes,
  normalizeWikiLintStatus,
  readWikiLintStatusOptions,
  wikiLintPermission
};
