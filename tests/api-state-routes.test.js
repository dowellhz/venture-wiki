const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createApiRouter } = require("../routes/api-router.js");
const { createMockResponse } = require("./helpers/http.js");

test("client and server keep the retired full-state write path absent", () => {
  const rootDir = path.resolve(__dirname, "..");
  const clientSource = fs.readFileSync(path.join(rootDir, "frontend/state-client.js"), "utf8");
  const backgroundJobSource = fs.readFileSync(path.join(rootDir, "frontend/background-job-controller.js"), "utf8");
  const routerSource = fs.readFileSync(path.join(rootDir, "routes/api-router.js"), "utf8");
  const routeSource = fs.readFileSync(path.join(rootDir, "routes/state-routes.js"), "utf8");

  assert.doesNotMatch(clientSource, /postJson\(\s*["']\/api\/state["']/);
  assert.doesNotMatch(clientSource, /persistStateToServer|allowClientStateWrite/);
  assert.doesNotMatch(clientSource, /hydrateServerBundle|hydrateFullState|requestJson\(\s*["']\/api\/state["']/);
  assert.doesNotMatch(backgroundJobSource, /requestJson\(\s*["']\/api\/state["']/);
  assert.doesNotMatch(routeSource, /req\.method === ["']POST["'] && url\.pathname === ["']\/api\/state["']/);
  assert.doesNotMatch(routeSource, /req\.method === ["']GET["'] && url\.pathname === ["']\/api\/state["']/);
  assert.doesNotMatch(routeSource, /allowClientStateWrite|allowFullStateOverwrite|state\.write\.ignored/);
  assert.doesNotMatch(routerSource, /readFullStateFallback\(["']api\.(?:state\.client|wiki_directory)["']/);
});

test("api router does not expose the retired client full state write endpoint", async () => {
  const router = createApiRouter({
    authService: { requireAuth: async () => ({ username: "tester" }) },
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    }
  });
  const res = createMockResponse();

  const handled = await router.handle(
    { method: "POST", headers: {} },
    res,
    new URL("http://localhost/api/state")
  );

  assert.equal(handled, false);
  assert.equal(res.body, "");
});

test("api router does not expose the retired full client state read endpoint", async () => {
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => { throw new Error("full state must not be read"); },
    readClientState: async () => { throw new Error("client state must not be read"); }
  });
  const res = createMockResponse();

  const handled = await router.handle(
    { method: "GET", headers: {} },
    res,
    new URL("http://localhost/api/state")
  );

  assert.equal(handled, false);
  assert.equal(res.body, "");
});

test("api router reads core client state without full state payload", async () => {
  let fullReadCalled = false;
  let coreReadCalled = false;
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => {
      fullReadCalled = true;
      return { entries: [{ id: "full" }], sources: [{ id: "src_full", rawText: "large" }] };
    },
    readClientStateCore: async () => {
      coreReadCalled = true;
      return {
        entries: [{
          id: "entry_1",
          title: "行业",
          type: "行业",
          companyIntro: "large body",
          sourceIds: ["src_1"],
          claims: [{ id: "claim_large" }],
          claimSummary: {
            total: 3,
            accepted: 2,
            pending: 1,
            conflicted: 0,
            rejected: 0,
            withSources: 2,
            withoutSources: 1,
            coverageRatio: 0.6667,
            reviewRequired: true,
            byField: { 摘要: 1 }
          }
        }, {
          id: "person_1",
          title: "张三",
          type: "人物",
          personProfile: {
            currentTitle: "CEO",
            currentCompanies: ["蓝海智能"],
            industryCategories: [{ level1: "AI", level2: "模型" }],
            companyRelations: [{ companyEntryId: "company_1", companyName: "蓝海智能", role: "CEO", extra: "drop" }]
          },
          sections: { 行业分类: "AI / 模型", 人物简介: "large body" }
        }],
        drafts: [{ id: "draft_1", title: "草稿", sections: { big: "body" } }],
        sources: [{ id: "src_1", rawText: "large" }],
        pipeline: [{ id: "pipe_1" }]
      };
    },
    postgresWikiStore: {
      readAppStateValue: async (key) => key === "personDuplicateJudgeWorker" ? {
        reviewQueue: [{
          left: { id: "person_left", title: "张刘" },
          right: { id: "person_right", title: "张刘" },
          decision: { confidence: 0.5, recommendedAction: "review" }
        }]
      } : {}
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/state/core"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(coreReadCalled, true);
  assert.equal(fullReadCalled, false);
  assert.equal(payload.state.__core, true);
  assert.deepEqual(payload.state.sources, []);
  assert.deepEqual(payload.state.pipeline, []);
  assert.equal(payload.state.entries[0].companyIntro, undefined);
  assert.equal(payload.state.entries[0].sourceIds, undefined);
  assert.equal(payload.state.entries[0].claims, undefined);
  assert.equal(payload.state.directoryPages.companyRoot.total, 0);
  assert.equal(payload.state.personDuplicateReviewQueue[0].id, "person_left::person_right");
  assert.deepEqual(payload.state.entries[0].claimSummary, {
    total: 3,
    accepted: 2,
    pending: 1,
    conflicted: 0,
    rejected: 0,
    withSources: 2,
    withoutSources: 1,
    coverageRatio: 0.6667,
    reviewRequired: true
  });
  assert.deepEqual(payload.state.entries[1].personProfile.industryCategories, [{ level1: "AI", level2: "模型" }]);
  assert.deepEqual(payload.state.entries[1].personProfile.companyRelations, [{
    companyId: "",
    companyEntryId: "company_1",
    companyName: "蓝海智能",
    companyNames: [],
    role: "CEO",
    relationType: ""
  }]);
  assert.equal(payload.state.entries[1].sections.行业分类, "AI / 模型");
  assert.equal(payload.state.entries[1].sections.人物简介, undefined);
  assert.equal(payload.state.drafts[0].sections, undefined);
});

test("api router includes first company directory page in core state", async () => {
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readClientStateCore: async () => ({
      companyTaxonomy: [],
      entries: [{
        id: "company_1",
        title: "模型公司",
        type: "公司",
        summary: "模型公司摘要",
        updatedAt: "2026-01-02T00:00:00.000Z"
      }]
    })
  });
  const res = createMockResponse();

  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/state/core"));

  const payload = JSON.parse(res.body);
  assert.equal(payload.state.directoryPages.companyRoot.total, 1);
  assert.equal(payload.state.directoryPages.companyRoot.entries[0].id, "company_1");
  assert.equal(payload.state.directoryPages.companyRoot.entries[0].summary, "模型公司摘要");
});

test("api router keeps server directory counts in repeated core state hydration", async () => {
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readClientStateCore: async () => ({
      companyTaxonomy: [{ level1: "量子科技", level2: ["量子计算", "量子通信与安全"] }],
      entries: []
    }),
    postgresWikiStore: {
      readWikiDirectorySummary: async () => ({
        counts: { 公司: 534, 人物: 88 },
        companyTaxonomy: [{
          level1: "量子科技",
          count: 8,
          level2: [{ name: "量子计算", count: 6 }, { name: "量子通信与安全", count: 1 }]
        }]
      })
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/state/core"));

  const payload = JSON.parse(res.body);
  assert.deepEqual(payload.state.counts, {
    entries: 622,
    drafts: 0,
    sources: 0,
    pipeline: 0,
    byType: { 公司: 534, 人物: 88 }
  });
  assert.deepEqual(payload.state.companyTaxonomy, [{
    level1: "量子科技",
    count: 8,
    level2: [{ name: "量子计算", count: 6 }, { name: "量子通信与安全", count: 1 }]
  }]);
});

test("api router does not restore the retired state write endpoint for internal workers", async () => {
  const router = createApiRouter({
    internalApiToken: "token",
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    }
  });
  const res = createMockResponse();

  const handled = await router.handle(
    { method: "POST", headers: { "x-internal-worker-token": "token" } },
    res,
    new URL("http://localhost/api/state")
  );

  assert.equal(handled, false);
  assert.equal(res.body, "");
});
