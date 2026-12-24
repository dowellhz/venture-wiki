"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildSupplementalQueries,
  buildSupplementalSearchPlan,
  createEntryFieldSupplementService,
  filterSupplementalPagesByEntity,
  shouldSupplementField
} = require("../entry/entry-field-supplement-service.js");

test("field supplement query builder covers every supported field", () => {
  for (const field of ["CEO", "融资历史", "本轮融资", "财务与经营数据", "商业模式", "客户与案例", "经营进展", "行业地位", "竞争对手"]) {
    const queries = buildSupplementalQueries("Acme", field, {});
    assert.equal(queries.length >= 3, true, field);
    assert.equal(queries.every((item) => item.section === field && item.query.includes("Acme")), true);
  }
  assert.deepEqual(buildSupplementalQueries("", "unknown"), []);
  const financing = buildSupplementalQueries("Acme", "融资历史", { current: "2025年完成A轮融资", incoming: "2026年完成B轮融资" });
  assert.equal(financing.length > 0, true);
});

test("field supplement plan limits remediation searches to requested target sections", () => {
  const plan = buildSupplementalSearchPlan({
    title: "Acme",
    sections: {},
    formattedSections: {}
  }, {
    selectedSections: {},
    formattedSections: {}
  }, {
    targetFields: ["CEO"],
    maxFields: 9,
    maxQueriesPerField: 3
  });
  assert.deepEqual(plan.map((item) => item.section), ["CEO"]);
});

test("field supplement supports Profile V2 product remediation targets", () => {
  const plan = buildSupplementalSearchPlan({
    title: "月之暗面",
    sections: { 产品与服务: "" },
    formattedSections: {}
  }, {
    selectedSections: { 产品与服务: "" },
    formattedSections: {}
  }, {
    targetFields: ["产品与服务"],
    maxFields: 9,
    maxQueriesPerField: 3
  });
  assert.deepEqual(plan.map((item) => item.section), ["产品与服务"]);
  assert.equal(plan[0].queries.every((item) => item.query.includes("月之暗面")), true);
});

test("field supplement uses AI entity review to remove same-name pages", async () => {
  const pages = [
    { url: "https://cuflow.ai", title: "CuFlow learning", rawText: "CuFlow learning 是目标公司的 AI 学习平台。" },
    { url: "https://github.test/cuflow", title: "CuFlow PCB", rawText: "CuFlow PCB 是一个 EDA 开源项目。" }
  ];
  const result = await filterSupplementalPagesByEntity({
    entry: { title: "CuFlow" },
    pages,
    modelAnalysisService: { classifyCompanySourcePages: async () => [
      { index: 0, relevant: true, confidence: 0.99, evidenceQuote: "CuFlow learning 是目标公司的 AI 学习平台。" },
      { index: 1, relevant: false, confidence: 0.99, reason: "同名 EDA 项目" }
    ] }
  });
  assert.deepEqual(result.pages.map((page) => page.url), ["https://cuflow.ai"]);
  assert.equal(result.rejected.length, 1);
});

test("field supplement decisions cover rejection, missing data and formatted evidence", () => {
  assert.equal(shouldSupplementField("CEO", "Long current CEO profile with verified career history", "short"), true);
  assert.equal(shouldSupplementField("商业模式", "", ""), true);
  assert.equal(shouldSupplementField("融资历史", "", "plain financing", { incomingFormatted: {} }), true);
  assert.equal(shouldSupplementField("融资历史", "", "| 日期 | 轮次 |\n|---|---|\n|2026|A轮|", { incomingFormatted: {} }), false);
  assert.equal(shouldSupplementField("财务与经营数据", "", "plain finance", { incomingFormatted: {} }), true);
  assert.equal(shouldSupplementField("财务与经营数据", "", "| 年份 | 收入 |\n|---|---|\n|2026|1亿|", { incomingFormatted: {} }), false);
});

test("field supplement plan respects limits and evidence reasons", () => {
  const plan = buildSupplementalSearchPlan({ title: "Acme", sections: {}, formattedSections: {} }, {
    selectedSections: {},
    formattedSections: {},
    fieldEvidence: [
      { field: "CEO", status: "weak", sources: [{ sourceTrust: "current_snapshot" }] },
      { section: "商业模式", status: "conflict", sources: [{ sourceTrust: "public" }] },
      null
    ]
  }, { maxFields: 2, maxQueriesPerField: 1 });
  assert.equal(plan.length, 2);
  assert.equal(plan[0].queries.length, 1);
  assert.deepEqual(plan[0].reasons, ["weak_evidence", "current_snapshot_only"]);
  assert.deepEqual(plan[1].reasons, []);
  assert.equal(buildSupplementalSearchPlan({ title: "Acme", sections: {} }, { fieldEvidence: "bad" }, { maxFields: 0 }).length, 9);
});

test("field supplement service skips non-company and unavailable crawler paths", async () => {
  let service = createEntryFieldSupplementService({ id: () => "s1", now: () => "now" });
  assert.deepEqual(await service.maybeSupplementLowQualityFields({ entry: { id: "e1", type: "公司" }, draftData: {}, material: {}, sources: [], context: {}, state: {} }), {});
  service = createEntryFieldSupplementService({ crawlerService: { fetchCompanyInfoByQueries: async () => assert.fail("must not fetch") }, id: () => "s1", now: () => "now" });
  assert.deepEqual(await service.maybeSupplementLowQualityFields({ entry: { id: "e1", type: "人物" }, draftData: {}, material: {}, sources: [], context: {}, state: {} }), {});
});

test("field supplement service records a no-result search", async () => {
  const audits = [];
  const progress = [];
  const service = createEntryFieldSupplementService({
    crawlerService: { fetchCompanyInfoByQueries: async (_name, queries) => { assert.equal(queries.length > 0, true); return { pages: [], text: "" }; } },
    appendAuditEvent: async (...args) => audits.push(args),
    id: () => "source-1",
    now: () => "2026-07-14T00:00:00.000Z"
  });
  const result = await service.maybeSupplementLowQualityFields({
    entry: { id: "e1", title: "Acme", type: "公司", sections: {}, formattedSections: {} },
    draftData: { selectedSections: {}, formattedSections: {}, fieldEvidence: [] },
    material: {}, sources: [], state: {}, context: { reportProgress: (event) => progress.push(event) }
  });
  assert.equal(result.plan.length, 9);
  assert.equal(progress[0].stage, "public-enrichment");
  assert.deepEqual(audits.map(([type]) => type), ["entry.field_supplement.plan", "entry.field_supplement.no_result"]);
});

test("field supplement service ranks pages and creates a supplemental source", async () => {
  const audits = [];
  const service = createEntryFieldSupplementService({
    crawlerService: { fetchCompanyInfoByQueries: async () => ({
      sourceText: "",
      pages: [
        { title: "Acme funding", url: "https://example.test/a", rawText: "Acme raised $10M Series A led by Example Ventures. ".repeat(10) },
        { title: "Empty", url: "https://example.test/empty", rawText: "" }
      ]
    }) },
    appendAuditEvent: async (...args) => audits.push(args),
    modelAnalysisService: {
      classifyCompanySourcePages: async (_entry, pages) => pages.map((page, index) => ({
        index,
        sameEntity: true,
        confidence: 0.99,
        evidenceQuote: String(page.rawText || "").slice(0, 80)
      }))
    },
    id: (prefix) => `${prefix}-1`,
    now: () => "2026-07-14T00:00:00.000Z"
  });
  const result = await service.maybeSupplementLowQualityFields({
    entry: { id: "e1", title: "Acme", type: "公司", sections: {}, formattedSections: {} },
    draftData: { selectedSections: {}, formattedSections: {}, fieldEvidence: [{ field: "融资历史", status: "conflict" }] },
    material: {}, sources: [], state: {}, context: {}
  });
  assert.equal(result.source.id, "src-1");
  assert.equal(result.source.publicPages.length, 1);
  assert.match(result.source.parsedText, /raised \$10M/);
  assert.match(result.text, /目标栏目/);
  assert.equal(audits.at(-1)[0], "entry.field_supplement.sources_collected");
});
