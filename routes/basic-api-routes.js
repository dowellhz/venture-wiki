const { connectorStatusList } = require("./connector-routes.js");
const { createLogger } = require("../shared/logger.js");
const { Result } = require("../shared/result.js");
const { describeProductionRuntimeUnit } = require("../core/production-runtime-units.js");

const clientLogger = createLogger({ name: "client-log" });

function createBasicApiRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  stateFile,
  deploymentInfo = {},
  connectorServices = {},
  serviceHealth = () => ({}),
  storageReadiness = async () => Result.ok({ mode: "local", databaseConfigured: false }),
  readAuditEvents,
  postgresWikiStore,
  clientLog = clientLogger,
  nowMs = () => Date.now()
} = {}) {
  let logWindowStartedAt = nowMs();
  let logCount = 0;
  async function handlePublic(req, res, url) {
    if (req.method === "GET" && url.pathname === "/api/health") {
      logApi(req.method, url.pathname);
      return json(res, buildHealthPayload({ deploymentInfo }));
    }
    if (req.method === "GET" && url.pathname === "/api/ready") {
      logApi(req.method, url.pathname);
      let readiness;
      try {
        readiness = await storageReadiness();
      } catch (error) {
        readiness = Result.fail(error);
      }
      const payload = buildReadinessPayload(readiness);
      return json(res, payload, payload.ok ? 200 : 503);
    }
    if (req.method === "POST" && url.pathname === "/api/client-log") {
      const payload = await readBodyJson(req);
      const event = sanitizeClientLog(payload);
      if (!event) return json(res, Result.fail("Invalid client event"), 400);
      const now = nowMs();
      if (now - logWindowStartedAt >= 60000) {
        logWindowStartedAt = now;
        logCount = 0;
      }
      if (logCount >= 60) return json(res, Result.fail("Client log limit reached"), 429);
      logCount += 1;
      logApi(req.method, url.pathname);
      clientLog.info(event.event, event.detail);
      return json(res, { ok: true });
    }
    return false;
  }

  async function handleProtected(req, res, url) {
    if (req.method === "GET" && url.pathname === "/api/health/details") {
      logApi(req.method, url.pathname);
      return json(res, { ...buildHealthPayload({ deploymentInfo }), kind: "diagnostics", stateFile,
        connectors: connectorStatusList(connectorServices), services: serviceHealth(),
        databasePool: await postgresWikiStore?.readPoolMetrics?.(),
        crawlerDomains: await postgresWikiStore?.readCrawlerDomainHealth?.() });
    }
    if (req.method === "GET" && url.pathname === "/api/audit") {
      logApi(req.method, url.pathname);
      const limit = Number(url.searchParams.get("limit") || 20);
      const events = postgresWikiStore?.readAuditEvents
        ? await postgresWikiStore.readAuditEvents(limit)
        : await readAuditEvents(limit);
      return json(res, { events });
    }
    return false;
  }

  return { handlePublic, handleProtected };
}

function buildHealthPayload({ deploymentInfo = {} } = {}) {
  const deployment = typeof deploymentInfo === "function" ? deploymentInfo() : deploymentInfo;
  return {
    ok: true,
    kind: "liveness",
    readinessPath: "/api/ready",
    runtimeUnit: describeProductionRuntimeUnit("wiki-api"),
    deployment: { commit: deployment?.commit || "", ref: deployment?.ref || "" },
    time: new Date().toISOString()
  };
}

function buildReadinessPayload(readiness = {}) {
  return {
    ok: readiness?.ok !== false,
    kind: "readiness",
    mode: String(readiness?.mode || ""),
    databaseConfigured: readiness?.databaseConfigured === true,
    runtimeUnit: describeProductionRuntimeUnit("wiki-api"),
    time: new Date().toISOString()
  };
}

function sanitizeClientLog(payload) {
  if (!["app-start", "warn", "error", "company-list-fill"].includes(payload?.event)) return null;
  const input = payload.detail || {};
  const detail = {};
  for (const key of ["line", "page"]) {
    if (Number.isSafeInteger(input[key]) && input[key] >= 0) detail[key] = input[key];
  }
  // Public telemetry carries location, never free-form errors, query strings or credentials.
  for (const key of ["href", "source"]) {
    if (typeof input[key] !== "string" || input[key].length > 2048) continue;
    try {
      const url = new URL(input[key]);
      if (["http:", "https:"].includes(url.protocol)) detail[key] = url.pathname.slice(0, 256);
    } catch { /* Ignore non-URL telemetry. */ }
  }
  return { event: payload.event, detail };
}

module.exports = { createBasicApiRoutes, buildHealthPayload, buildReadinessPayload, sanitizeClientLog };
