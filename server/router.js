const { AUTH_PATHS: MCP_AUTH_PATHS } = require("../routes/mcp-oauth-routes.js");
const { corsHeaders, text } = require("../shared/http-utils.js");
const { observeHttpRequest } = require("./http-request-observer.js");
const { HttpBodyError, createBodyReadBudget, jsonBodyPolicy } = require("../shared/http-json-body-reader.js");
const { getWikiPublicHostname, matchesHostname } = require("../shared/http-request-origin.js");

function createRequestRouter({
  apiRouter,
  staticFileHandler,
  logger,
  requestCapacity = createBodyReadBudget({ maxReaders: 22 }),
  mcpCapacity = createBodyReadBudget({ maxReaders: 2 }),
  authenticationCapacity = createBodyReadBudget({ maxReaders: 4 }),
  backgroundSearchCapacity = createBodyReadBudget({ maxReaders: 4 }),
  publicHostname = getWikiPublicHostname(),
  redirectHttpPublicHost = (req, res) => defaultRedirectHttpPublicHost(req, res, publicHostname)
} = {}) {
  if (!apiRouter || typeof apiRouter.handle !== "function") {
    throw new TypeError("createRequestRouter requires apiRouter.handle");
  }
  if (!staticFileHandler || typeof staticFileHandler.handle !== "function") {
    throw new TypeError("createRequestRouter requires staticFileHandler.handle");
  }
  return async function handleRequest(req, res) {
    let releaseCapacity;
    observeHttpRequest({ req, res, logger });
    try {
      if (req.method === "OPTIONS") {
        res.writeHead(204, corsHeaders());
        return res.end();
      }
      if (redirectHttpPublicHost(req, res)) return undefined;
      const url = new URL(req.url, `http://${req.headers.host}`);
      if ((url.pathname.startsWith("/api/") || url.pathname === "/mcp" || MCP_AUTH_PATHS.has(url.pathname)) && !["/api/health", "/api/ready"].includes(url.pathname)) {
        const capacity = url.pathname === "/mcp" || MCP_AUTH_PATHS.has(url.pathname) ? mcpCapacity
          : url.pathname.startsWith("/api/auth/") ? authenticationCapacity
          : url.pathname === "/api/odr/search" ? backgroundSearchCapacity : requestCapacity;
        releaseCapacity = capacity.acquire(["GET", "HEAD"].includes(req.method) ? 1 : jsonBodyPolicy(req).maxBytes);
        if (!releaseCapacity) {
          res.setHeader?.("Retry-After", "5");
          throw new HttpBodyError(503, "Request capacity exhausted; retry later");
        }
      }
      const apiHandled = await apiRouter.handle(req, res, url);
      if (apiHandled !== false) return apiHandled;
      if (req.method === "GET" || req.method === "HEAD") {
        return staticFileHandler.handle(req, res, url);
      }
      return text(res, 405, "Method not allowed");
    } catch (error) {
      if (error instanceof HttpBodyError) {
        res.setHeader?.("Connection", "close");
        return text(res, error.statusCode, error.message);
      }
      logger?.error?.("request failure", req.method, req.url, error?.stack || error?.message || error);
      return text(res, 500, "Internal server error");
    } finally { releaseCapacity?.(); }
  };
}

function defaultRedirectHttpPublicHost(req, res, publicHostname = getWikiPublicHostname()) {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
    .split(",")[0]
    .trim();
  const hostname = host.replace(/:\d+$/, "").toLowerCase();
  if (!matchesHostname(hostname, publicHostname)) return false;
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const cfVisitor = String(req.headers["cf-visitor"] || "").toLowerCase();
  if (proto === "https" || cfVisitor.includes('"scheme":"https"')) return false;
  res.writeHead(308, {
    Location: `https://${host}${req.url || "/"}`,
    "Cache-Control": "no-store"
  });
  res.end();
  return true;
}

module.exports = {
  createRequestRouter,
  defaultRedirectHttpPublicHost
};
