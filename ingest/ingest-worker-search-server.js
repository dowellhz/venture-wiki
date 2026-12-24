const { createServer: createNodeServer } = require("node:http");

function createIngestWorkerSearchServer({
  port = null,
  internalResearchSearchService = null,
  loadInternalResearchSearchService = null,
  createHttpServer = createNodeServer,
  getInternalToken = () => "",
  log = () => {},
  reportError = () => {}
}) {
  let server = null;
  let resolvedSearchService = internalResearchSearchService;
  let searchServicePromise = null;

  async function resolveSearchService() {
    if (resolvedSearchService) return resolvedSearchService;
    if (typeof loadInternalResearchSearchService !== "function") return null;
    if (!searchServicePromise) {
      searchServicePromise = Promise.resolve()
        .then(loadInternalResearchSearchService)
        .then((service) => {
          resolvedSearchService = service;
          return service;
        })
        .catch((error) => {
          searchServicePromise = null;
          throw error;
        });
    }
    return searchServicePromise;
  }

  function readSearchStatus() {
    return {
      loaded: Boolean(resolvedSearchService),
      loading: Boolean(searchServicePromise && !resolvedSearchService),
      ...(resolvedSearchService?.getStatus?.() || {})
    };
  }

  async function start() {
    if (port === null || port === false) return null;
    server = createHttpServer(async (req, res) => {
      try {
        const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
        if (req.method === "GET" && url.pathname === "/health") {
          return writeJson(res, { ok: true, service: "industry-research-search", status: readSearchStatus() });
        }
        if (req.method !== "POST" || url.pathname !== "/api/internal/research-search") {
          return writeJson(res, { ok: false, error: "not found" }, 404);
        }
        if (!isInternalWorkerRequest(req, getInternalToken())) {
          return writeJson(res, { ok: false, error: "forbidden" }, 403);
        }
        const payload = await readRequestJson(req);
        const service = await resolveSearchService();
        if (!service?.search) return writeJson(res, { ok: false, error: "内部搜索服务未启用" }, 503);
        const result = await service.search(payload);
        return writeJson(res, result, result.httpStatus || (result.ok === false ? 503 : 200));
      } catch (error) {
        reportError(error);
        return writeJson(res, { ok: false, error: error.message || String(error) }, 500);
      }
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    log(`industry research search server listening on 127.0.0.1:${server.address()?.port || port}`);
    return server;
  }

  async function close() {
    if (!server) return;
    const current = server;
    server = null;
    await new Promise((resolve) => {
      current.close(resolve);
    });
  }

  return { close, start, resolveSearchService, readSearchStatus };
}

function isInternalWorkerRequest(req, expectedToken = "") {
  const expected = String(expectedToken || "").trim();
  const actual = String(req?.headers?.["x-internal-worker-token"] || "").trim();
  if (expected && actual === expected) return true;
  const address = String(req?.socket?.remoteAddress || "").trim();
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
}

async function readRequestJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text);
}

function writeJson(res, payload, status = 200) {
  const body = JSON.stringify(payload || {});
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

module.exports = { createIngestWorkerSearchServer, isInternalWorkerRequest };
