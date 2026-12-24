/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const assert = require("node:assert/strict");

const test = require("node:test");

const { createApiRouter, _test } = require("../routes/api-router.js");

const { createMockResponse } = require("./helpers/http.js");

const { createApiRouteTestbed } = require("./helpers/api-route.js");
const { createTokenUsageProjectionService } = require("../operations/token-usage-projection-service.js");
const { createRuntimeConfigQueryService } = require("../operations/runtime-config-query-service.js");
const { createRuntimeConfigCommandService } = require("../operations/runtime-config-command-service.js");

test("api router protects MCP when neither session auth nor token auth is available", async () => {
  const router = createApiRouter({
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    }
  });
  const res = createMockResponse();

  const handled = await router.handle(
    { method: "POST", headers: {} },
    res,
    new URL("http://localhost/mcp")
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 401);
  assert.equal(JSON.parse(res.body).error, "Unauthorized");
});

test("api router handles health route", async () => {
  const testbed = createApiRouteTestbed({
    stateFile: "/tmp/state.json",
    deploymentInfo: { commit: "abc123", ref: "main" },
    connectorServices: {
      feishu: { getStatus: () => ({ name: "飞书", status: "已启用" }) }
    }
  });
  const { payload, res } = await testbed.handle("/api/health");
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.kind, "liveness");
  assert.equal(payload.readinessPath, "/api/ready");
  assert.deepEqual(payload.deployment, { commit: "abc123", ref: "main" });
  assert.equal(payload.connectors, undefined);
  assert.equal(payload.stateFile, undefined);
  assert.deepEqual(testbed.calls, ["GET /api/health"]);
});

test("retained US drafts require authentication before reading checkpoint content", async () => {
  let reads = 0;
  const router = createApiRouter({
    json: (res, payload, status = 200) => { res.writeHead(status); res.end(JSON.stringify(payload)); },
    postgresWikiStore: { readLatestPipelineCheckpoint: async () => { reads += 1; return null; } }
  });
  const res = createMockResponse();
  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/us-company/radar/draft?id=private"));
  assert.equal(res.statusCode, 401);
  assert.equal(reads, 0);
});

test("api router reads deployment metadata dynamically for health responses", async () => {
  let deploymentInfo = { commit: "old", ref: "main" };
  const testbed = createApiRouteTestbed({
    deploymentInfo: () => deploymentInfo
  });

  const before = await testbed.handle("/api/health");
  deploymentInfo = { commit: "new", ref: "main" };
  const after = await testbed.handle("/api/health");

  assert.equal(before.payload.deployment.commit, "old");
  assert.equal(after.payload.deployment.commit, "new");
});

test("api router bootstrap returns unauthenticated without reading state", async () => {
  let stateRead = false;
  const testbed = createApiRouteTestbed({
    authService: {
      currentUser: async () => null,
      requireAuth: async () => {
        throw new Error("bootstrap should not call protected auth gate");
      }
    },
    readClientStateCore: async () => {
      stateRead = true;
      return {};
    }
  });
  const { payload, res } = await testbed.handle("/api/auth/bootstrap");

  assert.equal(res.statusCode, 200);
  assert.equal(payload.authenticated, false);
  assert.equal(stateRead, false);
});

test("api router prefers compact period aggregates over token audit details", async () => {
  let periodOptions = null;
  let grandTotalsRead = false;
  const repository = {
    readTokenUsageAuditEvents: async () => assert.fail("detail rows should not be read"),
    readTokenUsagePeriodAggregates: async (options) => {
      periodOptions = options;
      return [];
    },
    readTokenUsageGrandTotals: async () => {
      grandTotalsRead = true;
      return [];
    },
    readTokenUsageAuditAggregates: async () => assert.fail("legacy grand total reader should not be used")
  };
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    tokenUsageService: createTokenUsageProjectionService({ repository })
  });

  const { payload } = await testbed.handle("/api/token-usage?days=7");

  assert.equal(payload.ok, true);
  assert.deepEqual(periodOptions, { days: 7 });
  assert.equal(grandTotalsRead, true);
});

test("api router rejects token usage summary for non-admin users", async () => {
  let auditRead = false;
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "reader" }) },
    readAuditEvents: async () => {
      auditRead = true;
      return [];
    }
  });

  const { payload, res } = await testbed.handle("/api/token-usage?days=7");

  assert.equal(res.statusCode, 403);
  assert.deepEqual(payload, { ok: false, error: "forbidden" });
  assert.equal(auditRead, false);
});

test("api router forwards Feishu webhook to connector", async () => {
  const testbed = createApiRouteTestbed({
    readBodyJson: async () => ({ challenge: "abc" }),
    connectorServices: {
      feishu: { handleWebhook: async (payload) => ({ challenge: payload.challenge }) }
    }
  });
  const { payload, res } = await testbed.handle("/api/connectors/feishu/webhook", { method: "POST" });

  assert.equal(res.statusCode, 200);
  assert.deepEqual(payload, { challenge: "abc" });
});

test("api router returns false for non-api static routes", async () => {
  const router = createApiRouter({});
  const res = createMockResponse();
  const handled = await router.handle({ method: "GET" }, res, new URL("http://localhost/index.html"));
  assert.equal(handled, false);
  assert.equal(res.body, "");
});

test("api router tests Open Deep Research connection", async () => {
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin", role: "admin" }) },
    runtimeConfigCommandService: createRuntimeConfigCommandService({
      openDeepResearchClient: {
        testConnection: async () => ({ ok: true, latencyMs: 12, baseUrl: "http://127.0.0.1:2024" })
      }
    })
  });
  const { payload, res } = await testbed.handle("/api/open-deep-research-test", { method: "POST" });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(payload, { ok: true, latencyMs: 12, baseUrl: "http://127.0.0.1:2024" });
});

test("api router exposes industry report relation graph", async () => {
  const testbed = createApiRouteTestbed({
    researchGraphService: {
      getIndustryReportGraph: async (options) => ({
        ok: true,
        options,
        nodes: [{ id: "rgn_report_1", type: "report", label: "报告A", entryId: "entry_1" }],
        edges: []
      })
    }
  });
  const { payload, res } = await testbed.handle("/api/research-graph/industry?limit=12&edgeLimit=34");

  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.options.limit, "12");
  assert.equal(payload.options.edgeLimit, "34");
  assert.equal(payload.nodes[0].entryId, "entry_1");
});

test("api router filters html error pages from research search", async () => {
  const testbed = createApiRouteTestbed({
    readBodyJson: async () => ({ subject: "具身智能", queries: ["具身智能 投资"] }),
    internalResearchSearchProxyUrl: "",
    crawlerService: {
      fetchConfiguredSearchInfo: async () => ({
        urls: ["https://wiki.example/error", "https://example.com/report"],
        pages: [{
          url: "https://wiki.example/error",
          title: "wiki.example | 502: Bad gateway",
          rawText: "<!DOCTYPE html><html><head><title>wiki.example | 502: Bad gateway</title></head><body>Cloudflare</body></html>"
        }, {
          url: "https://example.com/report",
          title: "行业报告",
          rawText: "具身智能投资价值正文"
        }],
        providers: ["test"]
      })
    }
  });
  const { payload } = await testbed.handle("/api/internal/research-search", {
    method: "POST",
    socket: { remoteAddress: "127.0.0.1" }
  });

  assert.equal(payload.pages.length, 1);
  assert.equal(payload.pages[0].url, "https://example.com/report");
  assert.deepEqual(payload.urls, ["https://example.com/report"]);
  assert.doesNotMatch(JSON.stringify(payload), /<!DOCTYPE html|Cloudflare|wiki\.example/);
});

test("api router attaches startup site search status to runtime config", async () => {
  const runtimeConfigQueryService = createRuntimeConfigQueryService({
    getRuntimeCrawlerConfig: () => ({}),
    getEditableRuntimeConfig: () => ({
      crawler: {
        startupSites: [
          { id: "36kr", name: "36氪", enabled: "1" },
          { id: "cyzone", name: "创业邦", enabled: "1" }
        ]
      }
    }),
    readCrawlerStatuses: () => ({
      cyzone: { statusCode: 403, checkedAt: "2026-06-25T00:00:00.000Z" }
    })
  });
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    runtimeConfigQueryService
  });
  const res = createMockResponse();

  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/runtime-config"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.crawler.startupSites[0].lastStatus, null);
  assert.equal(payload.crawler.startupSites[1].lastStatus.statusCode, 403);
});

test("api router refreshes Feishu long connections after runtime config save", async () => {
  let refreshed = 0;
  const audits = [];
  const runtimeConfigQueryService = createRuntimeConfigQueryService({
    getRuntimeCrawlerConfig: () => ({}),
    getEditableRuntimeConfig: () => ({ feishu: { connections: [] } })
  });
  const runtimeConfigCommandService = createRuntimeConfigCommandService({
    updateRuntimeConfig: async () => ({ updatedKeys: ["WIKI_FEISHU_CONNECTIONS"] }),
    runtimeConfigQueryService,
    feishuLongConnectionService: {
      start: async () => {
        refreshed += 1;
        return { state: "connected", status: "已连接", detail: "连接：4/4" };
      }
    },
    audit: { record: async (type, detail) => audits.push({ type, detail }) }
  });
  const router = createApiRouter({
    readBodyJson: async () => ({
      actor: "tester",
      feishu: {
        connections: [{
          id: "ytytyt",
          name: "YTYTYT",
          enabled: "1",
          subscriptionMode: "long_connection",
          appId: "cli_x",
          appSecret: "secret_x"
        }]
      }
    }),
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "admin" }) },
    runtimeConfigQueryService,
    runtimeConfigCommandService
  });
  const res = createMockResponse();

  await router.handle({ method: "POST", headers: {} }, res, new URL("http://localhost/api/runtime-config"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(refreshed, 1);
  assert.equal(payload.feishuLongConnectionRefresh.ok, true);
  assert.equal(payload.feishuLongConnectionRefresh.status.detail, "连接：4/4");
  assert.equal(audits.some((item) => item.type === "connector.feishu.long_connection.refresh"), true);
  assert.equal(audits.some((item) => item.type === "runtime.config.update" && item.detail.feishuLongConnectionRefresh?.ok), true);
});
