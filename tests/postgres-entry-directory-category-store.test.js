const assert = require("node:assert/strict");
const test = require("node:test");
const {
  readWikiDirectoryCompanyPageWithClient,
  upsertEntryDirectoryCategoriesWithClient
} = require("../storage/postgres/postgres-entry-directory-category-store.js");
const { getCompanyDirectoryClassificationSignature } = require("../shared/company-investment-category-matcher.js");
const { readWikiDirectoryPageWithClient } = require("../storage/postgres/wiki-store/postgres-generic-directory-page-store.js");

test("postgres company directory projection fails closed without authoritative classification", async () => {
  const calls = [];
  const entry = {
    id: "ant",
    type: "公司",
    title: "示例支付公司",
    summary: "公司提供支付账户和钱包功能。"
  };
  await upsertEntryDirectoryCategoriesWithClient(async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [] };
  }, entry, {
    taxonomy: [
      { level1: "金融科技", level2: ["支付"] },
      { level1: "Web3 与加密", level2: ["钱包"] },
      { level1: "其他", level2: ["未明确领域"] }
    ]
  });

  assert.deepEqual(JSON.parse(calls[0].params[3]), []);
  assert.equal(calls[0].params[4], "待分类（缺失）");
  assert.equal(calls[0].params[5], "示例支付公司");
  assert.equal(calls[0].params[9], "未明确");
  assert.equal(JSON.parse(calls[0].params[11]).summary, "公司提供支付账户和钱包功能。");
});

test("postgres company directory projection persists a current AI category", async () => {
  const calls = [];
  const taxonomy = [
    { level1: "金融科技", level2: ["支付"] },
    { level1: "其他", level2: ["未明确领域"] }
  ];
  const entry = {
    id: "ant",
    type: "公司",
    title: "示例支付公司",
    summary: "公司提供跨境支付服务。"
  };
  entry.directoryCategoryClassification = {
    method: "ai",
    sourceSignature: getCompanyDirectoryClassificationSignature(entry),
    categories: [{ level1: "金融科技", level2: "支付", confidence: 0.96 }]
  };
  await upsertEntryDirectoryCategoriesWithClient(async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [] };
  }, entry, { taxonomy });

  assert.deepEqual(JSON.parse(calls[0].params[3]), [{ level1: "金融科技", level2: "支付" }]);
  assert.equal(calls[0].params[7], "金融科技");
  assert.equal(calls[0].params[8], "支付");
});

test("postgres company directory page filters stages and categories before pagination", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows: [{
        total: 2,
        total_pages: 2,
        current_page: 2,
        stages: ["未明确", "战略投资", "Pre-B轮", "A+++轮", "A轮", "Pre-A+轮", "种子++轮", "B轮"],
        categories: ["先进制造", "AI 与智能化"],
        entries: [{
          id: "company_1",
          title: "模型公司",
          entry_type: "公司",
          status: "已发布",
          data: {
            summary: "模型",
            companyAliases: ["Model Co"]
          },
          company_stage: "B轮",
          directory_categories: [{ level1: "AI 与智能化", level2: "大模型" }],
          directory_category_text: "AI 与智能化 / 大模型"
        }]
      }] };
    }
  };

  const page = await readWikiDirectoryCompanyPageWithClient(client, {
    page: 2,
    pageSize: 1,
    level1: "",
    level2: "",
    stageFilters: ["B轮"],
    categoryFilters: ["AI 与智能化"],
    taxonomy: [
      { level1: "AI 与智能化", level2: ["大模型"] },
      { level1: "先进制造", level2: ["工业软件"] }
    ]
  });

  assert.equal(page.total, 2);
  assert.equal(page.currentPage, 2);
  assert.equal(page.entries[0].id, "company_1");
  assert.equal(page.entries[0].stage, "B轮");
  assert.equal(page.entries[0].investmentFieldText, "AI 与智能化 / 大模型");
  assert.equal(page.entries[0].categoryText, "AI 与智能化 / 大模型");
  assert.deepEqual(page.filterOptions, {
    stages: ["种子++轮", "Pre-A+轮", "A轮", "A+++轮", "Pre-B轮", "B轮", "战略投资", "未明确"],
    categories: ["AI 与智能化", "先进制造"]
  });
  assert.deepEqual(page.route.stageFilters, ["B轮"]);
  assert.deepEqual(page.route.categoryFilters, ["AI 与智能化"]);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /cardinality\(\$3::text\[\]\)/);
  assert.match(calls[0].sql, /directory\.company_stage = ANY/);
  assert.match(calls[0].sql, /directory\.category_level1 = ANY/);
  assert.match(calls[0].sql, /ORDER BY directory\.sort_key DESC/);
  assert.doesNotMatch(calls[0].sql, /wiki_entries/);
  assert.doesNotMatch(calls[0].sql, /jsonb_array_elements/);
  assert.doesNotMatch(calls[0].sql, /ROW_NUMBER\(\)/);
  assert.doesNotMatch(calls[0].sql, /financing,rounds,-1,round/);
  assert.deepEqual(calls[0].params, ["", "", ["B轮"], ["AI 与智能化"], 1, 2]);
});

test("postgres generic directory page filters and paginates before returning entry JSON", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows: [{
        total: 1,
        total_pages: 1,
        current_page: 1,
        content_type_counts: { research_report: 3, paper_analysis: 1 },
        entries: [{
          id: "industry_1",
          title: "模型论文解读",
          entry_type: "行业",
          status: "已发布",
          content_type: "paper_analysis",
          data: { summary: "摘要", researchTemplate: "paper_analysis" }
        }]
      }] };
    }
  };

  const page = await readWikiDirectoryPageWithClient(client, {
    type: "行业",
    page: 1,
    pageSize: 10,
    graphNodeType: "technology",
    graphKey: "model",
    graphLabel: "模型",
    relationEntryIds: ["industry_1"],
    contentType: "paper_analysis"
  });

  assert.equal(page.entries[0].id, "industry_1");
  assert.equal(page.entries[0].contentType, "paper_analysis");
  assert.deepEqual(page.contentTypeCounts, { research_report: 3, paper_analysis: 1, prospectus_analysis: 0 });
  assert.deepEqual(calls[0].params, ["行业", "", "", ["industry_1"], "paper_analysis", 10, 1]);
  assert.match(calls[0].sql, /COALESCE\(entry\.status, ''\) <> '已归档'/);
  assert.match(calls[0].sql, /entry\.id = ANY\(\$4::text\[\]\)/);
  assert.match(calls[0].sql, /content_relation_assertions/);
  assert.doesNotMatch(calls[0].sql, /entry\.data->'sections'.*LIKE/s);
  assert.match(calls[0].sql, /page_ids/);
  assert.match(calls[0].sql, /JOIN wiki_entries entry ON entry\.id = page_ids\.id/);
  assert.match(calls[0].sql, /ROW_NUMBER\(\) OVER/);
  assert.doesNotMatch(calls[0].sql, /SELECT entry\.data\s+FROM wiki_entries\s+ORDER BY/);
});

test("postgres person directory restores current role from legacy sections", async () => {
  let sql = "";
  const client = {
    query: async (statement) => {
      sql = statement;
      return { rows: [{
      total: 1,
      total_pages: 1,
      current_page: 1,
      entries: [{
        id: "person_chen",
        title: "陈东坡",
        entry_type: "人物",
        status: "已发布",
        data: {
          type: "人物",
          title: "陈东坡",
          sections: {
            关联公司: "川土微",
            当前任职: "川土微 · CEO、董事长 · 当前任职"
          }
        },
        person_categories: [{
          level1: "半导体与硬件",
          level2: "芯片设计"
        }],
        person_relations: {
          currentTitle: "CEO、董事长",
          currentCompanies: ["川土微"]
        }
      }]
      }] };
    }
  };

  const page = await readWikiDirectoryPageWithClient(client, { type: "人物" });

  assert.equal(page.entries[0].currentTitle, "CEO、董事长");
  assert.deepEqual(page.entries[0].currentCompanies, ["川土微"]);
  assert.equal(page.entries[0].categoryText, "半导体与硬件 / 芯片设计");
  assert.match(sql, /assertion\.predicate IN/);
  assert.match(sql, /person_current_role_at_company/);
  assert.match(sql, /person_associated_with_company/);
  assert.match(sql, /jsonb_array_elements\(COALESCE\(CASE WHEN entry\.entry_type = '人物'/);
  assert.match(sql, /ORDER BY priority, level1, level2\s+LIMIT 2/);
  assert.match(sql, /AS person_relations/);
  assert.match(sql, /JOIN wiki_entries entry ON entry\.id = page_ids\.id/);
});

test("postgres person directory prefers relation role and merges relation companies", async () => {
  const client = {
    query: async () => ({ rows: [{
      total: 1,
      total_pages: 1,
      current_page: 1,
      entries: [{
        id: "person_gai",
        title: "盖坤",
        entry_type: "人物",
        status: "已发布",
        data: {
          type: "人物",
          title: "盖坤",
          sections: {
            关联公司: "快手",
            当前任职: "快手 · 内容理解应用、推荐大模型及视频生成大模型技术布局负责人 · 当前任职"
          }
        },
        person_categories: [{ level1: "AI与智能化", level2: "AIGC" }],
        person_relations: {
          currentTitle: "CEO",
          currentCompanies: ["可灵AI"]
        }
      }]
    }] })
  };

  const page = await readWikiDirectoryPageWithClient(client, { type: "人物" });

  assert.equal(page.entries[0].currentTitle, "CEO");
  assert.deepEqual(page.entries[0].currentCompanies, ["可灵AI", "快手"]);
  assert.equal(page.entries[0].categoryText, "AI与智能化 / AIGC");
});

test("postgres industry graph filter accepts an explicit empty relation result", async () => {
  let params = null;
  const client = {
    query: async (_sql, values) => {
      params = values;
      return { rows: [{ total: 0, total_pages: 1, current_page: 1, entries: [] }] };
    }
  };

  await readWikiDirectoryPageWithClient(client, {
    type: "行业",
    graphKey: "model",
    relationEntryIds: []
  });

  assert.deepEqual(params[3], []);
});
