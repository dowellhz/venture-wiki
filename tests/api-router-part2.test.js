/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const assert = require("node:assert/strict");

const test = require("node:test");

const { createApiRouter, _test } = require("../routes/api-router.js");

const { createMockResponse } = require("./helpers/http.js");

const { createApiRouteTestbed } = require("./helpers/api-route.js");
const { createTokenUsageProjectionService } = require("../operations/token-usage-projection-service.js");

test("MCP token auth accepts configured bearer and worker tokens only", () => {
  assert.equal(_test.isMcpTokenRequest({
    headers: { authorization: "Bearer mcp-secret" }
  }, "mcp-secret"), true);
  assert.equal(_test.isMcpTokenRequest({
    headers: { "x-internal-worker-token": "mcp-secret" }
  }, "mcp-secret"), true);
  assert.equal(_test.isMcpTokenRequest({
    headers: { authorization: "Bearer wrong" }
  }, "mcp-secret"), false);
  assert.equal(_test.isMcpTokenRequest({
    headers: { authorization: "Bearer " }
  }, ""), false);
});

test("api router routes an authenticated MCP bearer request", async () => {
  const testbed = createApiRouteTestbed({
    internalApiToken: "mcp-secret",
    authService: {
      requireAuth: async () => {
        throw new Error("valid MCP bearer token must bypass session auth");
      }
    }
  });

  const { handled, payload, res } = await testbed.handle("/mcp", {
    method: "GET",
    headers: { authorization: "Bearer mcp-secret" }
  });

  assert.equal(handled, true);
  assert.equal(res.statusCode, 405);
  assert.equal(payload.error.code, -32000);
});

test("api router stops after public health response before auth", async () => {
  let authCalled = false;
  const testbed = createApiRouteTestbed({
    authService: {
      requireAuth: async () => {
        authCalled = true;
        throw new Error("auth should not be called for health");
      }
    }
  });
  const { handled, payload, res } = await testbed.handle("/api/health");

  assert.equal(handled, true);
  assert.equal(authCalled, false);
  assert.equal(res.headWrites, 1);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
});

test("api router exposes storage readiness separately from liveness", async () => {
  const ready = createApiRouteTestbed({
    postgresWikiStore: {
      isEnabled: () => true,
      checkReadiness: async () => ({
        ok: true,
        mode: "postgres",
        databaseConfigured: true
      })
    }
  });
  const unavailable = createApiRouteTestbed({
    postgresWikiStore: {
      isEnabled: () => true,
      checkReadiness: async () => ({
        ok: false,
        mode: "postgres",
        databaseConfigured: true,
        error: "pgvector unavailable"
      })
    }
  });

  const readyResponse = await ready.handle("/api/ready");
  const unavailableResponse = await unavailable.handle("/api/ready");

  assert.equal(readyResponse.res.statusCode, 200);
  assert.equal(readyResponse.payload.kind, "readiness");
  assert.equal(readyResponse.payload.mode, "postgres");
  assert.equal(unavailableResponse.res.statusCode, 503);
  assert.deepEqual(
    Object.keys(unavailableResponse.payload).sort(),
    ["databaseConfigured", "kind", "mode", "ok", "runtimeUnit", "time"]
  );
  assert.equal(unavailableResponse.payload.ok, false);
  assert.equal("error" in unavailableResponse.payload, false);
});

test("api router exposes system status", async () => {
  const testbed = createApiRouteTestbed();
  const { payload, res } = await testbed.handle("/api/system-status");

  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(typeof payload.process.pid, "number");
  assert.equal(typeof payload.process.memory.rss, "number");
  assert.equal(typeof payload.process.cpu.percentSinceStart, "number");
  assert.equal(typeof payload.system.memory.total, "number");
  assert.equal(Array.isArray(payload.system.loadAverage), true);
});

test("api router bootstraps authenticated user with core state", async () => {
  const testbed = createApiRouteTestbed({
    stateFile: "/tmp/state.json",
    authService: {
      currentUser: async () => ({ username: "admin", role: "admin" }),
      requireAuth: async () => {
        throw new Error("bootstrap should not call protected auth gate");
      }
    },
    readClientStateCore: async () => ({
      entries: [{ id: "entry_1", title: "测试企业", type: "公司" }],
      sources: [],
      drafts: [],
      pipeline: []
    }),
    serviceHealth: () => ({ postgres: { ok: true } })
  });
  const { payload, res } = await testbed.handle("/api/auth/bootstrap");

  assert.equal(res.statusCode, 200);
  assert.equal(payload.authenticated, true);
  assert.equal(payload.user.username, "admin");
  assert.equal(payload.state.entries[0].title, "测试企业");
  assert.equal(payload.state.directoryPages.companyRoot.entries[0].title, "测试企业");
  assert.equal(payload.serverInfo.ok, true);
  assert.deepEqual(testbed.calls, ["GET /api/auth/bootstrap"]);
});

test("api router bootstraps initial scope with complete lightweight directory state", async () => {
  let fullCoreRead = false;
  const companyRoot = { total: 1, entries: [{ id: "company_1", title: "测试企业" }] };
  const testbed = createApiRouteTestbed({
    authService: {
      currentUser: async () => ({ username: "admin", role: "admin" }),
      requireAuth: async () => {
        throw new Error("bootstrap should not call protected auth gate");
      }
    },
    readClientStateCore: async () => {
      fullCoreRead = true;
      return { entries: [], drafts: [{ id: "draft_1" }], counts: { drafts: 1 } };
    },
    postgresWikiStore: {
      readWikiDirectorySummary: async () => ({ counts: { 公司: 1 }, companyTaxonomy: [], personTaxonomy: [] }),
      readWikiDirectoryCompanyRootPage: async () => companyRoot,
      readAppStateValue: async (key) => key === "personDuplicateJudgeWorker" ? {
        reviewQueue: [{
          left: { id: "person_left", title: "张刘" },
          right: { id: "person_right", title: "张刘" },
          decision: { confidence: 0.5, recommendedAction: "review" }
        }]
      } : {}
    }
  });

  const { payload, res } = await testbed.handle("/api/auth/bootstrap?scope=initial");

  assert.equal(res.statusCode, 200);
  assert.equal(fullCoreRead, true);
  assert.equal(payload.state.__partialCore, undefined);
  assert.deepEqual(payload.state.entries, []);
  assert.equal(payload.state.drafts[0].id, "draft_1");
  assert.equal(payload.state.counts.byType.公司, 1);
  assert.equal(payload.state.directoryPages.companyRoot.entries[0].title, "测试企业");
  assert.equal(payload.state.personDuplicateReviewQueue[0].id, "person_left::person_right");
});

test("api router keeps initial bootstrap drafts consistent with core state", async () => {
  const drafts = [
    { id: "draft_active", title: "待处理草稿", status: "草稿" },
    { id: "draft_archived", title: "已归档草稿", status: "已归档" }
  ];
  const testbed = createApiRouteTestbed({
    authService: {
      currentUser: async () => ({ username: "admin", role: "admin" }),
      requireAuth: async () => ({ username: "admin", role: "admin" })
    },
    readClientStateCore: async () => ({
      entries: [],
      drafts,
      sources: [],
      pipeline: [],
      counts: { entries: 0, drafts: drafts.length, sources: 0, pipeline: 0 }
    }),
    postgresWikiStore: {
      readWikiDirectorySummary: async () => ({ counts: {}, companyTaxonomy: [] }),
      readWikiDirectoryCompanyRootPage: async () => ({ total: 0, entries: [] }),
      readAppStateValue: async () => ({})
    }
  });

  const bootstrap = await testbed.handle("/api/auth/bootstrap?scope=initial");
  const core = await testbed.handle("/api/state/core");

  assert.deepEqual(bootstrap.payload.state.drafts.map((draft) => draft.id), ["draft_active"]);
  assert.deepEqual(core.payload.state.drafts.map((draft) => draft.id), ["draft_active"]);
  assert.equal(bootstrap.payload.state.counts.drafts, 1);
  assert.equal(core.payload.state.counts.drafts, 1);
});

test("api router falls back to local directory state when postgres is disabled", async () => {
  const testbed = createApiRouteTestbed({
    authService: {
      currentUser: async () => ({ username: "admin", role: "admin" })
    },
    readClientStateCore: async () => ({
      entries: [{ id: "entry_local", title: "本地企业", type: "公司" }],
      sources: [],
      drafts: [],
      pipeline: []
    }),
    postgresWikiStore: {
      isEnabled: () => false,
      readWikiDirectorySummary: async () => {
        throw new Error("disabled postgres reader must not run");
      },
      readWikiDirectoryCompanyRootPage: async () => {
        throw new Error("disabled postgres reader must not run");
      },
      checkReadiness: async () => ({
        ok: true,
        mode: "local",
        databaseConfigured: false
      })
    }
  });

  const { payload, res } = await testbed.handle("/api/auth/bootstrap?scope=initial");

  assert.equal(res.statusCode, 200);
  assert.equal(payload.state.entries[0].title, "本地企业");
  assert.equal(payload.state.directoryPages.companyRoot.entries[0].title, "本地企业");
});

test("api router exposes token usage summary", async () => {
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    tokenUsageService: createTokenUsageProjectionService({
      readAuditEvents: async () => [{
        type: "model.token_usage",
        at: new Date().toISOString(),
        detail: {
          type: "公司研究",
          inputTokens: 10,
          outputTokens: 5,
          totalTokens: 15,
          calls: 1
        }
      }]
    })
  });
  const { payload, res } = await testbed.handle("/api/token-usage?days=7");

  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.total.totalTokens, 15);
  assert.equal(payload.byType.find((item) => item.type === "企业研究").totalTokens, 15);
  assert.deepEqual(testbed.calls, ["GET /api/token-usage"]);
});

test("api router bounds token usage audit reads by requested days", async () => {
  let requestedOptions = null;
  const repository = {
    readTokenUsageAuditEvents: async (options) => {
      requestedOptions = options;
      return [];
    }
  };
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    tokenUsageService: createTokenUsageProjectionService({ repository })
  });

  const { payload } = await testbed.handle("/api/token-usage?days=3");

  assert.equal(payload.ok, true);
  assert.deepEqual(requestedOptions, { days: 3, limit: 0 });
});

test("production-shaped API prefers the injected Control Plane token usage service", async () => {
  const calls = [];
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    tokenUsageService: {
      getSummary: async (message) => {
        calls.push(message);
        return { ok: true, days: 14, total: { totalTokens: 21 } };
      }
    },
    postgresWikiStore: {
      readTokenUsagePeriodAggregates: async () => {
        throw new Error("concrete token usage store must not run");
      }
    }
  });

  const { payload } = await testbed.handle("/api/token-usage?days=14");

  assert.equal(payload.total.totalTokens, 21);
  assert.deepEqual(calls, [{ days: "14" }]);
});

test("api router lets readers inspect runtime config but rejects config mutations", async () => {
  let updated = false;
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "reader", role: "user" }) },
    runtimeConfigQueryService: {
      readRuntimeConfig: async () => ({ crawler: {} })
    },
    updateRuntimeEnvConfig: async () => {
      updated = true;
      return { updatedKeys: [] };
    }
  });

  const read = await testbed.handle("/api/runtime-config");
  const write = await testbed.handle("/api/runtime-config", { method: "POST" });

  assert.equal(read.res.statusCode, 200);
  assert.equal(write.res.statusCode, 403);
  assert.equal(write.payload.requiredPermission, "config.manage");
  assert.equal(updated, false);
});

test("production-shaped API reads runtime configuration through Control Plane", async () => {
  const calls = [];
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "reader", role: "user" }) },
    runtimeConfigQueryService: {
      readModelConfig: async () => {
        calls.push("model");
        return { activeId: "main" };
      },
      readRuntimeConfig: async () => {
        calls.push("runtime");
        return { crawler: { startupSites: [] } };
      },
      readConsistency: async () => {
        calls.push("consistency");
        return { ok: true };
      }
    },
    getRuntimeCrawlerConfig: () => {
      throw new Error("legacy runtime config reader must not run");
    }
  });

  const model = await testbed.handle("/api/model-config");
  const runtime = await testbed.handle("/api/runtime-config");
  const consistency = await testbed.handle("/api/runtime-config/consistency");

  assert.equal(model.payload.activeId, "main");
  assert.deepEqual(runtime.payload.crawler.startupSites, []);
  assert.equal(consistency.payload.ok, true);
  assert.deepEqual(calls, ["model", "runtime", "consistency"]);
});

test("production-shaped API writes runtime configuration through Control Plane", async () => {
  const calls = [];
  const commandService = {
    updateConfig: async (message) => {
      calls.push(["update", message]);
      return { ok: true, updatedKeys: ["crawler"], config: { crawler: {} } };
    },
    testModel: async (message) => {
      calls.push(["model", message]);
      return { ok: true };
    }
  };
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin", role: "admin" }) },
    readBodyJson: async (req) => JSON.parse(req.body || "{}"),
    runtimeConfigCommandService: commandService,
    updateRuntimeEnvConfig: async () => {
      throw new Error("legacy runtime config updater must not run");
    }
  });

  const update = await testbed.handle("/api/runtime-config", {
    method: "POST",
    body: JSON.stringify({ crawler: {} })
  });
  const model = await testbed.handle("/api/model-test", {
    method: "POST",
    body: JSON.stringify({ role: "qa" })
  });

  assert.equal(update.payload.ok, true);
  assert.equal(model.payload.ok, true);
  assert.deepEqual(calls, [
    ["update", { payload: { crawler: {} }, actor: "admin" }],
    ["model", { role: "qa" }]
  ]);
});

test("api router denies a smoke account before dispatching a non-allowlisted write", async () => {
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "smoke-e2e", role: "smoke" }) }
  });

  const response = await testbed.handle("/api/drafts/reject", { method: "POST" });

  assert.equal(response.handled, true);
  assert.equal(response.res.statusCode, 403);
  assert.equal(response.payload.code, "SMOKE_WRITE_ROUTE_DENIED");
  assert.deepEqual(testbed.calls, []);
});

test("OAuth MCP routing challenges anonymous clients and grants only the memory surface", async () => {
  const { InvalidTokenError } = require("@modelcontextprotocol/sdk/server/auth/errors.js");
  const calls = [];
  const runtime = {
    challenge: 'Bearer resource_metadata="https://wiki.example/.well-known/oauth-protected-resource/mcp"',
    oauthRoutes: { matches: url => url.pathname === "/register", handle: async () => { calls.push("register"); return true; } },
    provider: { verifyAccessToken: async token => {
      if (token !== "oauth-token") throw new InvalidTokenError("invalid");
      return { extra: { user: { username: "alice" } } };
    } },
    routes: { handle: async (_req, _res, _url, context) => { calls.push(context.currentUser.username); return true; } }
  };
  const testbed = createApiRouteTestbed({ mcpMemoryRuntime: runtime });
  for (const headers of [{}, { authorization: "Bearer wrong" }]) {
    const response = await testbed.handle("/mcp", { method: "POST", headers });
    assert.equal(response.res.statusCode, 401);
    assert.equal(response.res.headers["WWW-Authenticate"], runtime.challenge);
  }
  await testbed.handle("/mcp", { method: "POST", headers: { authorization: "Bearer oauth-token" } });
  await testbed.handle("/register", { method: "POST" });
  assert.deepEqual(calls, ["alice", "register"]);
});
