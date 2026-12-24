const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createWikiLintResearchService,
  isRelevantResearchSource,
  normalizePlanQueries,
  normalizeResearchSource
} = require("../quality/wiki-lint-research-service.js");

test("wiki lint research uses existing linked sources without calling crawler", async () => {
  let crawlerCalled = false;
  const service = createWikiLintResearchService({
    crawlerService: {
      fetchCompanyInfoByQueries: async () => {
        crawlerCalled = true;
        return {};
      }
    },
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const result = await service.researchPlan({
    findingId: "finding1",
    strategy: "existing_sources",
    category: "citation_missing",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司"
  }, {
    entry: { id: "entry1", sourceIds: ["src1"] },
    sources: [
      { id: "src1", title: "官网", path: "https://example.com", parsedText: "测试公司由张三创办。" },
      { id: "src2", title: "无关来源", parsedText: "不应进入 bundle。" }
    ]
  });

  assert.equal(result.ok, true);
  assert.equal(crawlerCalled, false);
  assert.equal(result.bundle.status, "succeeded");
  assert.equal(result.bundle.sources.length, 1);
  assert.equal(result.bundle.sources[0].sourceId, "src1");
  assert.match(result.bundle.text, /测试公司由张三创办/);
});

test("wiki lint research calls crawler for web research plans with bounded queries and pages", async () => {
  const calls = [];
  const audits = [];
  const service = createWikiLintResearchService({
    maxQueries: 2,
    maxPages: 1,
    crawlerService: {
      fetchCompanyInfoByQueries: async (companyName, queries, context) => {
        calls.push({ companyName, queries, context });
        return {
          urls: ["https://a.example", "https://b.example"],
          pages: [
            { title: "A", url: "https://a.example", query: queries[0].query, rawText: "测试公司 CEO 张三拥有多年行业经验。" },
            { title: "B", url: "https://b.example", query: queries[1].query, rawText: "测试公司近期发布新产品。" }
          ]
        };
      }
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const result = await service.researchPlan({
    findingId: "finding1",
    strategy: "web_research",
    category: "thin_ceo_profile",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司",
    targetFields: ["sections.CEO"],
    queries: ["测试公司 CEO", "测试公司 创始人", "测试公司 经营"]
  }, { actor: "test" });

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].companyName, "测试公司");
  assert.deepEqual(calls[0].queries.map((item) => item.query), ["测试公司 CEO", "测试公司 创始人"]);
  assert.equal(calls[0].context.queryLimit, 2);
  assert.equal(result.bundle.sources.length, 1);
  assert.deepEqual(result.bundle.urls, ["https://a.example", "https://b.example"]);
  assert.equal(audits[0].type, "wiki.lint.research");
  assert.equal(audits[0].detail.pages, 1);
});

test("wiki lint research fails web research when crawler returns no usable sources", async () => {
  const audits = [];
  const service = createWikiLintResearchService({
    crawlerService: {
      fetchCompanyInfoByQueries: async () => ({
        urls: ["https://example.com/search-result"],
        pages: [
          { title: "搜索结果", url: "https://example.com/search-result", rawText: "" }
        ]
      })
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const result = await service.researchPlan({
    findingId: "finding1",
    strategy: "web_research",
    category: "thin_ceo_profile",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司",
    queries: ["测试公司 CEO"]
  }, { actor: "test" });

  assert.equal(result.ok, false);
  assert.equal(result.error, "no-research-sources");
  assert.equal(result.bundle.status, "failed");
  assert.deepEqual(result.bundle.urls, ["https://example.com/search-result"]);
  assert.equal(audits.at(-1).type, "wiki.lint.research.failure");
  assert.equal(audits.at(-1).detail.reason, "no-research-sources");
});

test("wiki lint research filters weakly related web pages before patch generation", async () => {
  const service = createWikiLintResearchService({
    crawlerService: {
      fetchCompanyInfoByQueries: async () => ({
        urls: ["https://irrelevant.example", "https://company.example"],
        pages: [
          { title: "行业榜单", url: "https://irrelevant.example", rawText: "这里介绍很多公司，但没有目标企业和管理团队信息。" },
          { title: "测试公司新闻", url: "https://company.example", rawText: "测试公司创始人张三毕业于某大学，并曾任产品负责人。" }
        ]
      })
    },
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const result = await service.researchPlan({
    findingId: "finding1",
    strategy: "web_research",
    category: "thin_ceo_profile",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司",
    queries: ["测试公司 CEO 创始人"]
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.bundle.sources.map((source) => source.url), ["https://company.example"]);
});

test("wiki lint research skips manual review plans", async () => {
  const service = createWikiLintResearchService({
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const result = await service.researchPlan({
    findingId: "finding1",
    strategy: "manual_review",
    category: "cross_page_contradiction",
    targetId: "entry1",
    reason: "high-risk"
  });

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "high-risk");
  assert.equal(result.bundle.status, "skipped");
});

test("wiki lint research records crawler failures without throwing", async () => {
  const audits = [];
  const service = createWikiLintResearchService({
    crawlerService: {
      fetchCompanyInfoByQueries: async () => {
        throw new Error("search failed");
      }
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const result = await service.researchPlan({
    findingId: "finding1",
    strategy: "web_research",
    category: "company_field_gap",
    targetId: "entry1",
    title: "测试公司",
    queries: ["测试公司 产品"]
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /search failed/);
  assert.equal(audits[0].type, "wiki.lint.research.failure");
});

test("wiki lint research normalizes query and source shapes", () => {
  assert.deepEqual(normalizePlanQueries({
    category: "company_field_gap",
    targetFields: ["sections.CEO"],
    queries: [" A ", { query: "B" }, ""]
  }, 5), [
    { key: "lint_company_field_gap_1", section: "sections.CEO", query: "A" },
    { key: "lint_company_field_gap_2", section: "company_field_gap", query: "B" }
  ]);
  assert.deepEqual(normalizeResearchSource({
    id: "src1",
    title: "标题",
    path: "https://example.com",
    summary: " 摘要 正文 "
  }, { kind: "existing_source", maxTextLength: 2 }), {
    sourceId: "src1",
    title: "标题",
    url: "https://example.com",
    query: "",
    kind: "existing_source",
    fetchedAt: "",
    text: "摘要"
  });
});

test("wiki lint research relevance requires target company and leadership signals for CEO repairs", () => {
  assert.equal(isRelevantResearchSource({
    category: "thin_ceo_profile",
    title: "测试公司"
  }, {
    title: "测试公司融资新闻",
    text: "测试公司完成融资，但未提及团队。"
  }), false);
  assert.equal(isRelevantResearchSource({
    category: "thin_ceo_profile",
    title: "测试公司"
  }, {
    title: "测试公司官网",
    text: "测试公司创始人张三负责核心产品。"
  }), true);
});

test("budgeted research preserves exhaustion and cancellation instead of returning empty research", async () => {
  const failure = Object.assign(new Error("budget exhausted"), { code: "MODEL_BUDGET_EXHAUSTED" });
  let calls = 0;
  const service = createWikiLintResearchService({ crawlerService: { fetchCompanyInfoByQueries: async () => { calls++; throw failure; } } });
  const plan = { findingId: "f", strategy: "web_research", title: "公司", queries: ["公司"] };
  const context = { researchConfigRevision: "search-v1", modelCallBudget: {}, radarBusinessTaskId: "business", checkpoint: async () => ({ ok: true }) };
  await assert.rejects(service.researchPlan(plan, context), error => error === failure);
  assert.equal(calls, 1);
  await assert.rejects(service.researchPlan(plan, { ...context, checkpoint: undefined }), /checkpoint/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(service.researchPlan(plan, { ...context, signal: controller.signal }));
  assert.equal(calls, 1);
});

test("research and patch checkpoints resume together while body changes reuse completed research", async () => {
  const { createWikiLintPatchGeneratorService } = require("../quality/wiki-lint-patch-generator-service.js");
  let persisted = {};
  let searches = 0;
  let models = 0;
  let savesConfirmed = true;
  let configRevision = "search-v1";
  let config = { apiKey: "key", model: "patch-model" };
  let timestamp = 0;
  const plan = { findingId: "f", targetId: "e", targetType: "entry", title: "公司", strategy: "web_research",
    category: "company_field_gap", targetField: "sections.成立时间", targetFields: ["sections.成立时间"],
    autoApplyPolicy: "quality_gate", riskLevel: "medium", queries: ["公司 成立时间"] };
  const entry = { id: "e", title: "公司", sections: { 成立时间: "" }, sourceIds: [] };
  const budget = { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) };
  const context = () => ({ entry, sources: [], modelCallBudget: budget, modelCallOutputTokenLimit: 128,
    radarBusinessTaskId: "business", researchConfigRevision: configRevision, checkpointData: structuredClone(persisted),
    checkpoint: async update => {
      if (!savesConfirmed) return undefined;
      persisted = structuredClone({ ...persisted, ...update }); return { ok: true };
    } });
  const research = () => createWikiLintResearchService({ now: () => String(++timestamp), crawlerService: {
    fetchCompanyInfoByQueries: async (_name, queries, execution) => {
      searches++;
      assert.equal(execution.modelCallBudget, budget);
      return { pages: [{ title: "公司", url: "https://example.test", query: queries[0].query, rawText: "公司成立于2026年6月。" }] };
    }
  } });
  const generator = () => createWikiLintPatchGeneratorService({ getModelConfig: () => config,
    fetchImpl: async () => { models++; return { ok: true, json: async () => ({ choices: [{ message: {
      content: JSON.stringify({ patch: { confidence: 0.95, operations: [{ op: "set", path: "sections.成立时间",
        after: "2026年6月", sourceRefs: ["https://example.test"] }] } })
    } }] }) }; } });
  async function run() {
    const execution = context();
    const result = await research().researchPlan(plan, execution);
    assert.equal(result.ok, true);
    return generator().generatePatch(plan, result.bundle, execution);
  }
  const first = await run();
  assert.equal(first.ok, true);
  config = { ...config, apiKey: "rotated" };
  assert.deepEqual(await run(), first);
  assert.deepEqual([searches, models], [1, 1]);
  entry.summary = "正文更新，但研究问题未变";
  await run();
  assert.deepEqual([searches, models], [1, 2]);
  configRevision = "search-v2";
  await run();
  assert.deepEqual([searches, models], [2, 3]);
  plan.queries = ["公司 成立时间 新闻"];
  const latest = await run();
  assert.deepEqual([searches, models], [3, 4]);
  const confirmed = structuredClone(persisted);
  savesConfirmed = false;
  plan.queries = ["公司 新检索"];
  await assert.rejects(run(), /checkpoint/);
  assert.deepEqual([searches, models], [4, 4]);
  assert.deepEqual(persisted, confirmed);
  savesConfirmed = true;
  plan.queries = ["公司 成立时间 新闻"];
  assert.deepEqual(await run(), latest);
  assert.deepEqual([searches, models], [4, 4]);
});

test("empty research remains retryable and a saved bundle survives a later audit failure", async () => {
  let persisted = {};
  let searches = 0;
  let usable = false;
  const plan = { findingId: "f", targetId: "e", title: "公司", strategy: "web_research", queries: ["公司"] };
  const context = () => ({ modelCallBudget: {}, radarBusinessTaskId: "business", researchConfigRevision: "config",
    checkpointData: structuredClone(persisted), checkpoint: async update => {
      persisted = structuredClone({ ...persisted, ...update }); return { ok: true };
    } });
  const service = createWikiLintResearchService({ crawlerService: { fetchCompanyInfoByQueries: async () => {
    searches++; return { pages: usable ? [{ url: "https://example.test", rawText: "公司有效证据" }] : [] };
  } }, appendAuditEvent: async () => { if (usable) throw new Error("audit unavailable"); } });
  assert.equal((await service.researchPlan(plan, context())).ok, false);
  assert.deepEqual(persisted.wikiLintResearch.completedStages, []);
  usable = true;
  await assert.rejects(service.researchPlan(plan, context()), /audit unavailable/);
  const recovered = await service.researchPlan(plan, context());
  assert.equal(recovered.ok, true);
  assert.equal(searches, 2);
  assert.deepEqual(persisted.wikiLintResearch.completedStages, ["researched"]);
});

test("linked-source research resumes by source version and never falls back to unrelated records", async () => {
  let persisted = {};
  let tick = 0;
  const entry = { id: "e", sourceIds: ["s"] };
  const source = { id: "s", parsedText: "原始证据" };
  const context = () => ({ entry, sources: [source, { id: "unrelated", parsedText: "其他企业" }],
    modelCallBudget: {}, radarBusinessTaskId: "business", checkpointData: structuredClone(persisted),
    checkpoint: async update => { persisted = structuredClone({ ...persisted, ...update }); return { ok: true }; } });
  const service = createWikiLintResearchService({ now: () => String(++tick) });
  const plan = { findingId: "f", targetId: "e", strategy: "existing_sources" };
  const first = await service.researchPlan(plan, context());
  entry.summary = "仅修改正文";
  assert.deepEqual(await service.researchPlan(plan, context()), first);
  source.parsedText = "更新证据";
  assert.equal((await service.researchPlan(plan, context())).bundle.sources[0].text, "更新证据");
  entry.sourceIds = [];
  const empty = await service.researchPlan(plan, context());
  assert.equal(empty.ok, false);
  assert.deepEqual(empty.bundle.sources, []);
});
