const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { readBodyJson } = require("../shared/http-json-body-reader.js");

const {
  createRequestRouter,
  defaultRedirectHttpPublicHost
} = require("../server/router.js");

test("request capacity remains reserved through handling while liveness stays available", async () => {
  const { createBodyReadBudget } = require("../shared/http-json-body-reader.js");
  const requestCapacity = createBodyReadBudget({ maxReaders: 1, maxBytes: 10 });
  let finish;
  const router = createRequestRouter({ requestCapacity,
    apiRouter: { handle: async (_req, _res, url) => {
      if (url.pathname === "/api/work") await new Promise((resolve) => { finish = resolve; });
      return true;
    } }, staticFileHandler: { handle: async () => false } });
  const pending = router(createRequest({ url: "/api/work" }), createResponse());
  const rejected = createResponse();
  await router(createRequest({ url: "/api/work" }), rejected);
  assert.equal(rejected.statusCode, 503);
  await router(createRequest({ url: "/api/health" }), createResponse());
  assert.equal(requestCapacity.snapshot().readers, 1);
  finish();
  await pending;
  assert.equal(requestCapacity.snapshot().readers, 0);
});

test("request router handles CORS preflight before services", async () => {
  const calls = [];
  const router = createRequestRouter({
    apiRouter: { handle: async () => calls.push("api") },
    staticFileHandler: { handle: async () => calls.push("static") }
  });
  const res = createResponse();

  await router(createRequest({ method: "OPTIONS", url: "/api/state" }), res);

  assert.equal(res.statusCode, 204);
  assert.deepEqual(calls, []);
});

test("request router delegates API routes and stops when handled", async () => {
  const calls = [];
  const router = createRequestRouter({
    apiRouter: {
      handle: async (_req, _res, url) => {
        calls.push(["api", url.pathname]);
        return true;
      }
    },
    staticFileHandler: { handle: async () => calls.push(["static"]) }
  });

  await router(createRequest({ url: "/api/health" }), createResponse());

  assert.deepEqual(calls, [["api", "/api/health"]]);
});

test("request router delegates GET and HEAD fallthrough to static handler", async () => {
  const calls = [];
  const router = createRequestRouter({
    apiRouter: { handle: async () => false },
    staticFileHandler: {
      handle: async (req, _res, url) => {
        calls.push([req.method, url.pathname]);
        return true;
      }
    }
  });

  await router(createRequest({ method: "GET", url: "/app.js" }), createResponse());
  await router(createRequest({ method: "HEAD", url: "/index.html" }), createResponse());

  assert.deepEqual(calls, [["GET", "/app.js"], ["HEAD", "/index.html"]]);
});

test("request router returns 405 for non-static non-api methods", async () => {
  const router = createRequestRouter({
    apiRouter: { handle: async () => false },
    staticFileHandler: { handle: async () => true }
  });
  const res = createResponse();

  await router(createRequest({ method: "POST", url: "/index.html" }), res);

  assert.equal(res.statusCode, 405);
  assert.equal(res.body, "Method not allowed");
});

test("request router logs failures without exposing error details", async () => {
  const errors = [];
  const router = createRequestRouter({
    apiRouter: { handle: async () => { throw new Error("database password leaked"); } },
    staticFileHandler: { handle: async () => true },
    logger: { error: (...args) => errors.push(args) }
  });
  const res = createResponse();

  await router(createRequest({ url: "/api/failure" }), res);

  assert.equal(res.statusCode, 500);
  assert.equal(res.body, "Internal server error");
  assert.equal(errors.length, 1);
});

test("request router maps bounded JSON errors to client statuses and closes the connection", async () => {
  const router = createRequestRouter({
    apiRouter: { handle: async (req) => readBodyJson(req, { maxBytes: 10 }) },
    staticFileHandler: { handle: async () => false }
  });
  for (const [body, status] of [["invalid", 400], ["x".repeat(11), 413]]) {
    const req = Object.assign(Readable.from([Buffer.from(body)]), createRequest({ method: "POST", url: "/api/test" }));
    const res = createResponse();
    let connection;
    res.setHeader = (key, value) => { if (key === "Connection") connection = value; };
    await router(req, res);
    assert.equal(res.statusCode, status);
    assert.equal(connection, "close");
    assert.notEqual(res.body, body);
  }
});

test("public http redirect helper redirects configured public host", () => {
  const res = createResponse();
  const handled = defaultRedirectHttpPublicHost(createRequest({
    url: "/wiki",
    headers: {
      host: "wiki.example",
      "x-forwarded-proto": "http"
    }
  }), res, "wiki.example");

  assert.equal(handled, true);
  assert.equal(res.statusCode, 308);
  assert.equal(res.headers.Location, "https://wiki.example/wiki");
});

function createRequest({ method = "GET", url = "/", headers = { host: "localhost" } } = {}) {
  return { method, url, headers };
}

function createResponse() {
  return {
    body: "",
    headers: {},
    statusCode: 0,
    end(body = "") {
      this.body = Buffer.isBuffer(body) ? body.toString("utf8") : String(body || "");
    },
    writeHead(statusCode, headers = {}) {
      this.statusCode = statusCode;
      this.headers = headers;
    }
  };
}

test("saturated background and normal lanes cannot consume authentication capacity", async () => {
  const { createBodyReadBudget } = require("../shared/http-json-body-reader.js");
  const pendingResolvers = [];
  const router = createRequestRouter({
    requestCapacity: createBodyReadBudget({ maxReaders: 1 }),
    backgroundSearchCapacity: createBodyReadBudget({ maxReaders: 1 }),
    authenticationCapacity: createBodyReadBudget({ maxReaders: 1 }),
    apiRouter: { handle: async (_req, _res, url) => {
      if (["/api/odr/search", "/api/work"].includes(url.pathname)) {
        await new Promise(resolve => pendingResolvers.push(resolve));
      }
      return true;
    } },
    staticFileHandler: { handle: async () => false }
  });
  const background = router(createRequest({ method: "POST", url: "/api/odr/search" }), createResponse());
  const normal = router(createRequest({ url: "/api/work" }), createResponse());
  for (const url of ["/api/odr/search", "/api/work"]) {
    const response = createResponse();
    await router(createRequest({ url }), response);
    assert.equal(response.statusCode, 503);
  }
  const auth = createResponse();
  await router(createRequest({ url: "/api/auth/bootstrap" }), auth);
  assert.notEqual(auth.statusCode, 503);
  pendingResolvers.forEach(resolve => resolve());
  await Promise.all([background, normal]);
});

test("MCP calls have an independent capacity and cannot starve auth or normal API calls", async () => {
  const { createBodyReadBudget } = require("../shared/http-json-body-reader.js");
  const mcpCapacity = createBodyReadBudget({ maxReaders: 1 });
  let release;
  const seen = [];
  const router = createRequestRouter({ mcpCapacity,
    apiRouter: { handle: async (_req, _res, url) => {
      seen.push(url.pathname);
      if (url.pathname === "/mcp") await new Promise(resolve => { release = resolve; });
      return true;
    } }, staticFileHandler: { handle: async () => false } });
  const pending = router(createRequest({ url: "/mcp", method: "POST" }), createResponse());
  const rejected = createResponse();
  await router(createRequest({ url: "/mcp", method: "POST" }), rejected);
  assert.equal(rejected.statusCode, 503);
  await router(createRequest({ url: "/api/auth/bootstrap" }), createResponse());
  await router(createRequest({ url: "/api/state/core" }), createResponse());
  assert.ok(seen.includes("/api/auth/bootstrap") && seen.includes("/api/state/core"));
  release(); await pending;
});
