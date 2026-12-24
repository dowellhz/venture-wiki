const assert = require("node:assert/strict");
const test = require("node:test");
const { createResearchAgentService } = require("../company/public.js");
const {
  COMPANY_DETAIL_CORE_SECTIONS
} = require("../shared/company-detail-section-order.js");

function createService(overrides = {}) {
  return createResearchAgentService({
    crawlerService: { fetchCompanyInfoByQueries: async () => ({ pages: [] }) },
    getModelConfig: () => ({ requiresApiKey: true, apiKey: "" }),
    appendAuditEvent: async () => {},
    templates: { 公司: [] },
    noEvidenceText: "无证据",
    normalizeWikiText: (text) => String(text || ""),
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    isAbortError: () => false,
    getRuntimeValue: () => "",
    ...overrides
  });
}

test("research agent uses company research plan queries before dynamic planning", async () => {
  const fetchedQueries = [];
  const service = createResearchAgentService({
    crawlerService: {
      fetchCompanyInfoByQueries: async (_companyName, queries) => {
        fetchedQueries.push(...queries.map((item) => item.query));
        return {
          pages: queries.map((item, index) => ({
            url: `https://example.com/${index}`,
            title: item.section,
            rawText: `蓝海智能 ${item.query} 公开资料正文。`.repeat(4),
            query: item.query,
            section: item.section
          }))
        };
      }
    },
    getModelConfig: () => ({ requiresApiKey: true, apiKey: "" }),
    appendAuditEvent: async () => {},
    templates: { 公司: [] },
    noEvidenceText: "无证据",
    normalizeWikiText: (text) => String(text || ""),
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    isAbortError: () => false
  });

  const result = await service.enrichCompanyMaterial({
    companyName: "蓝海智能",
    text: "已有资料",
    researchPlan: {
      engine: "company_deep_research",
      gaps: [{ field: "融资信息", status: "missing", reason: "缺融资" }],
      queries: [
        { section: "融资信息", query: "蓝海智能 融资" },
        { section: "产品业务", query: "蓝海智能 产品" }
      ]
    }
  });

  assert.deepEqual(fetchedQueries.slice(0, 2), [
    "蓝海智能 融资历史 轮次 投资方",
    "蓝海智能 官网 公司介绍 主营业务"
  ]);
  assert.equal(fetchedQueries.length, 6);
  assert.equal(result.plan.rounds, 2);
  assert.equal(result.plan.queries[0].source, "company_research_plan");
  assert.match(result.text, /蓝海智能 融资/);
});

test("research agent records query planning token usage as web search", async () => {
  const previousFetch = global.fetch;
  const audits = [];
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      usage: { input_tokens: 20, output_tokens: 5 },
      choices: [{
        message: {
          content: JSON.stringify({
            gaps: [{ section: "融资历史", status: "missing", reason: "缺少融资证据" }],
            queries: [{ section: "融资历史", query: "蓝海智能 融资" }]
          })
        }
      }]
    })
  });
  try {
    const service = createResearchAgentService({
      crawlerService: {
        fetchCompanyInfoByQueries: async (_companyName, queries) => ({
          pages: queries.map((item) => ({
            url: "https://example.com/funding",
            title: item.section,
            rawText: "蓝海智能 融资 公开资料正文。".repeat(4),
            query: item.query,
            section: item.section
          }))
        })
      },
      getModelConfig: () => ({ requiresApiKey: false, baseUrl: "https://api.example.com", model: "deepseek-chat" }),
      appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
      templates: { 公司: ["融资历史"] },
      noEvidenceText: "无证据",
      normalizeWikiText: (text) => String(text || ""),
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
      isAbortError: () => false
    });

    await service.enrichCompanyMaterial({ companyName: "蓝海智能", text: "已有资料" });

    const usage = audits.find((event) => event.type === "model.token_usage");
    assert.equal(usage.detail.type, "联网检索");
    assert.equal(usage.detail.operation, "research_plan");
    assert.equal(usage.detail.totalTokens, 25);
  } finally {
    global.fetch = previousFetch;
  }
});

test("research agent returns an empty result without a company identity", async () => {
  const result = await createService().enrichCompanyMaterial({ text: "orphan material" });
  assert.deepEqual(result, { plan: { gaps: [], queries: [] }, urls: [], pages: [], text: "" });
});

test("research fallback plan does not stop on model coverage without verified evidence", async () => {
  let fetches = 0;
  const service = createService({
    crawlerService: {
      fetchCompanyInfoByQueries: async () => {
        fetches += 1;
        return { pages: [] };
      }
    }
  });
  const result = await service.enrichCompanyMaterial({
    companyName: "Acme",
    text: "正文仍可包含任意关键词，但停止只看结构化覆盖。",
    researchPlan: {
      engine: "company_deep_research",
      coverage: COMPANY_DETAIL_CORE_SECTIONS.map((field) => ({
        field,
        status: "sufficient",
        sourceCount: 1
      }))
    }
  });
  assert.equal(fetches, 1);
  assert.equal(result.plan.coverage.every((item) => item.status === "sufficient"), true);
  assert.equal(result.plan.stopReason, "no_new_sources");
  assert.equal(result.plan.evidenceCoverage.canStop, false);
});

test("research agent audits crawler failures and continues with existing material", async () => {
  const audits = [];
  const progress = [];
  const service = createService({
    crawlerService: {
      fetchCompanyInfoByQueries: async () => {
        throw new Error("search offline");
      }
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  const result = await service.enrichCompanyMaterial({ companyName: "Acme", text: "" }, {
    reportProgress: (event) => progress.push(event)
  });
  assert.equal(result.pages.length, 0);
  assert.equal(audits.some((event) => event.type === "research.search.failure"), true);
  assert.equal(progress[0].stage, "public-enrichment");
});

test("research agent propagates crawler cancellation without fallback audit", async () => {
  const aborted = new Error("aborted");
  aborted.name = "AbortError";
  let audits = 0;
  const service = createService({
    crawlerService: { fetchCompanyInfoByQueries: async () => { throw aborted; } },
    isAbortError: (error) => error === aborted,
    appendAuditEvent: async () => { audits += 1; }
  });
  await assert.rejects(service.enrichCompanyMaterial({ companyName: "Acme", text: "" }), (error) => error === aborted);
  assert.equal(audits, 1);
});

test("research planner falls back for missing credentials and empty identity", async () => {
  const service = createService();
  const empty = await service.planResearchQueries({ text: "" });
  assert.deepEqual(empty.coverage, []);
  assert.deepEqual(empty.gaps, []);
  assert.deepEqual(empty.queries, []);
  const fallback = await service.planResearchQueries({ companyName: "Acme", text: "" });
  assert.equal(fallback.coverage.length, 16);
  assert.equal(fallback.queries.length, 8);
  assert(fallback.queries.every((query) => query.query.startsWith("Acme ")));
  assert(fallback.queries.every((query) => query.intendedFields.length > 0));
});

test("research planner normalizes model gaps queries and complete endpoint URLs", async () => {
  const requests = [];
  const audits = [];
  const service = createService({
    getModelConfig: () => ({ requiresApiKey: false, baseUrl: "https://api.example.com/chat/completions?beta=1", model: "model" }),
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({
            gaps: [null, { section: "CEO", status: "unknown", reason: "x".repeat(250) }],
            queries: [null, { section: "CEO", query: "leadership" }, { section: "", query: "" }]
          }) } }]
        })
      };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  const plan = await service.planResearchQueries({ companyName: "Acme AI", text: "material" });
  assert.equal(requests[0].url, "https://api.example.com/chat/completions?beta=1");
  assert.equal(Object.hasOwn(requests[0].options.headers, "Authorization"), false);
  const systemPrompt = JSON.parse(requests[0].options.body).messages[0].content;
  assert.match(systemPrompt, /16 个国内公司核心栏目/);
  assert.match(systemPrompt, /技术与产品壁垒/);
  assert.match(systemPrompt, /竞争格局与差异化/);
  assert.match(systemPrompt, /StartupResearch 公开公司样本/);
  const ceo = plan.coverage.find((item) => item.field === "CEO");
  assert.equal(ceo.status, "weak");
  assert.equal(ceo.reason.length, 200);
  assert.equal(plan.queries[0].query, "Acme AI CEO 创始人 管理团队");
  assert.deepEqual(plan.queries[0].intendedFields, ["CEO"]);
  assert.equal(plan.methodology.id, "startupresearch_highlights");
  assert.equal(audits.some((event) => event.type === "research.plan"), true);
});

test("research planner clears timeout and audits HTTP and malformed JSON fallbacks", async () => {
  for (const response of [
    { ok: false, status: 503 },
    { ok: true, json: async () => ({ choices: [{ message: { content: "not json" } }] }) }
  ]) {
    let clears = 0;
    const audits = [];
    const service = createService({
      getModelConfig: () => ({ requiresApiKey: false, baseUrl: "https://api.example.com", model: "model" }),
      fetchImpl: async () => response,
      signalWithTimeout: () => ({ signal: undefined, clear: () => { clears += 1; } }),
      appendAuditEvent: async (type) => audits.push(type)
    });
    const plan = await service.planResearchQueries({ companyName: "Acme", text: "" });
    assert.equal(plan.queries.length, 8);
    assert(clears >= 1);
    assert(audits.includes("research.plan.fallback"));
  }
});

test("research planner opens a per-run circuit after the first model failure", async () => {
  let requests = 0;
  const context = {};
  const service = createService({
    getModelConfig: () => ({
      requiresApiKey: false,
      baseUrl: "https://api.example.com",
      model: "model"
    }),
    fetchImpl: async () => {
      requests += 1;
      return { ok: false, status: 503 };
    }
  });

  const first = await service.planResearchQueries({ companyName: "Acme", text: "" }, context);
  const requestsAfterFailure = requests;
  const second = await service.planResearchQueries({ companyName: "Acme", text: "more" }, context);

  assert.equal(first.queries.length, 8);
  assert.equal(second.queries.length, 8);
  assert.equal(requests, requestsAfterFailure);
  assert.equal(context.researchPlanCircuitOpen, true);
});

test("research agent excludes existing source URLs and stops after coverage becomes sufficient", async () => {
  let planningRound = 0;
  let searchCalls = 0;
  const receivedContexts = [];
  const service = createService({
    getModelConfig: () => ({
      requiresApiKey: false,
      baseUrl: "https://api.example.com",
      model: "model"
    }),
    fetchImpl: async () => {
      planningRound += 1;
      const sufficient = planningRound > 1;
      return {
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                coverage: COMPANY_DETAIL_CORE_SECTIONS.map((field) => ({
                  field,
                  status: sufficient ? "sufficient" : "missing",
                  sourceCount: sufficient ? 1 : 0
                })),
                queries: sufficient ? [] : [{
                  section: "团队",
                  intendedFields: ["CEO", "创始团队"],
                  query: "Acme CEO founders"
                }]
              })
            }
          }]
        })
      };
    },
    crawlerService: {
      fetchCompanyInfoByQueries: async (_companyName, queries, context) => {
        searchCalls += 1;
        receivedContexts.push(context);
        return {
          pages: [{
            url: "https://acme.example.com/team",
            title: "Acme team",
            rawText: "Acme CEO Alice and founder Bob.".repeat(20),
            query: queries[0].query,
            intendedFields: queries[0].intendedFields,
            entityRelevance: {
              decision: "accepted",
              evidenceState: "accepted_evidence"
            }
          }]
        };
      }
    }
  });

  const result = await service.enrichCompanyMaterial({
    companyName: "Acme",
    text: "",
    sources: [{
      url: "https://EXAMPLE.com/already-used/?utm_source=test#part"
    }]
  });

  assert.equal(planningRound, 2);
  assert.equal(searchCalls, 1);
  assert.deepEqual(receivedContexts[0].currentRunUrls, []);
  assert.deepEqual(receivedContexts[0].excludedUrls, [
    "https://example.com/already-used"
  ]);
  assert.equal(result.plan.stopReason, "coverage_sufficient");
  assert.equal(result.plan.coverageSummary.sufficient, COMPANY_DETAIL_CORE_SECTIONS.length);
});

test("research coverage audit failures do not discard completed research results", async () => {
  const progress = [];
  const service = createService({
    crawlerService: {
      fetchCompanyInfoByQueries: async (_companyName, queries) => ({
        pages: [{
          url: "https://acme.example.com/about",
          title: "Acme",
          rawText: "Acme company source body.".repeat(20),
          query: queries[0].query,
          intendedFields: queries[0].intendedFields
        }]
      })
    },
    appendAuditEvent: async () => {
      throw new Error("audit unavailable");
    }
  });

  const result = await service.enrichCompanyMaterial({ companyName: "Acme", text: "" }, {
    reportProgress: (event) => progress.push(event)
  });

  assert.equal(result.pages.length > 0, true);
  assert.equal(
    progress.some((event) => event.stage === "external-search-observability"),
    true
  );
});

test("research agent deduplicates queries and pages across bounded rounds", async () => {
  let planningRound = 0;
  let fetchRound = 0;
  const service = createService({
    getRuntimeValue: (key) => key === "RESEARCH_AGENT_MAX_ROUNDS" ? "9" : "",
    getModelConfig: () => ({ requiresApiKey: false, baseUrl: "https://api.example.com", model: "model" }),
    fetchImpl: async () => {
      planningRound += 1;
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({
          gaps: [{ section: "产品", status: "weak" }],
          queries: [
            { section: "产品", query: "Acme product" },
            { section: "产品", query: `Acme round ${planningRound}` }
          ]
        }) } }] })
      };
    },
    crawlerService: {
      fetchCompanyInfoByQueries: async () => {
        fetchRound += 1;
        return { pages: [
          { url: "https://example.com/shared", title: "Acme", rawText: "Acme evidence ".repeat(60) },
          { url: `https://reuters.com/acme-${fetchRound}`, title: "Acme", rawText: "Acme evidence ".repeat(60) }
        ] };
      }
    }
  });
  const result = await service.enrichCompanyMaterial({ companyName: "Acme", text: "" });
  assert.equal(result.plan.rounds, 3);
  assert.equal(result.urls.filter((url) => url.includes("shared")).length, 1);
  assert.equal(result.pages.length, 4);
  assert.match(result.text, /\[R1\]/);
});
