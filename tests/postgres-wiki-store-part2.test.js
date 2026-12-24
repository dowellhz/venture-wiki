/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const assert = require("node:assert/strict");

const test = require("node:test");

const { createPostgresWikiStore, _test } = require("../storage/postgres/postgres-wiki-store.js");

const { createPostgresIndustryReportStore } = require("../storage/postgres/postgres-industry-report-store.js");

const { createPostgresEntryReadStore } = require("../storage/postgres/postgres-core-data-store.js");

const {
  getCompanyDirectoryClassificationSignature
} = require("../shared/company-investment-category-matcher.js");

const { buildValidProspectusReport } = require("./helpers/industry-prospectus-fixtures.js");

test("top-level Postgres wiki store exposes the bulk US company source reader", () => {
  const store = createPostgresWikiStore({ databaseUrl: "" });

  assert.equal(typeof store.readUsCompanySourcesByCompanyIds, "function");
});

test("commit duplicate company target merges into existing company by aliases", () => {
  const existing = {
    id: "entry_existing",
    type: "公司",
    status: "已发布",
    title: "飞捷科思",
    summary: "飞捷科思是物理AI公司，已有较完整介绍。",
    companyIntro: "飞捷科思是物理AI公司，提供仿真、训练和部署平台。",
    companyAliases: ["飞捷科思智能科技（上海）有限公司"],
    sourceIds: ["src_old"],
    sections: { 公司简介: "飞捷科思是物理AI公司。" }
  };
  const incoming = {
    id: "entry_new",
    type: "公司",
    status: "已发布",
    title: "飞捷科思智能科技（上海）",
    summary: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
    companyIntro: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
    companyAliases: ["飞捷科思"],
    sourceIds: ["src_new"],
    sections: { 公司简介: "当前来源未找到相关可确认信息，需补充材料或人工核验。", 核心业务: "物理AI仿真平台。" },
    updatedAt: "2026-06-26T15:21:59.000Z"
  };
  incoming.directoryCategoryClassification = {
    method: "ai",
    sourceSignature: getCompanyDirectoryClassificationSignature({
      ...existing,
      sections: {
        公司简介: existing.sections.公司简介,
        核心业务: incoming.sections.核心业务
      }
    }),
    categories: [{ level1: "AI 与智能化", level2: "AI 应用", confidence: 0.95 }]
  };

  const match = _test.findMatchingCompanyEntry([existing], incoming);
  const merged = _test.mergeCommittedCompanyEntry(match, incoming);

  assert.equal(match.id, "entry_existing");
  assert.equal(merged.id, "entry_existing");
  assert.deepEqual(merged.sourceIds.sort(), ["src_new", "src_old"]);
  assert.equal(merged.summary, existing.summary);
  assert.equal(merged.sections.核心业务, "物理AI仿真平台。");
  assert.equal(
    merged.directoryCategoryClassification.sourceSignature,
    getCompanyDirectoryClassificationSignature(merged)
  );
});

test("person entry read path exposes stored derived company fields without rebuilding", () => {
  const entry = {
    id: "person_yex963",
    type: "人物",
    title: "柏冰",
    summary: "柏冰现任星熠智能 创始人兼CEO。",
    sections: {
      人物摘要: "柏冰现任星熠智能 创始人兼CEO。",
      人物简介: "柏冰现任星熠智能 创始人兼CEO。",
      关联公司: "星熠智能、星熠",
      当前任职: "星熠智能 · 创始人兼CEO · 当前任职"
    },
    personProfile: {
      currentCompanies: ["星熠智能"],
      companyRelations: [
        { companyEntryId: "entry_mqtfauoo_lrsfk", companyId: "entry_mqtfauoo_lrsfk", companyName: "星熠智能", role: "创始人兼 CEO", relationType: "current_role" },
        { companyName: "星熠智能", role: "创始人兼CEO", relationType: "past_role" },
        { companyName: "星熠", role: "创始人兼CEO", relationType: "current_role" }
      ],
      profileText: "柏冰，创始人兼CEO，拥有20余年HRO、RPO、BPO业务管理经验。"
    },
    personFacts: [
      {
        id: "fact_current",
        personId: "person_yex963",
        factType: "current_role",
        status: "accepted",
        confidence: 0.82,
        value: { organization: "星熠智能", role: "创始人兼CEO", period: "当前任职" },
        normalizedValue: { organization: "星熠智能", role: "创始人兼CEO", period: "当前任职", isCurrent: true }
      }
    ]
  };

  const normalized = { ...entry };

  assert.equal(normalized.sections.关联公司, "星熠智能、星熠");
  assert.deepEqual(normalized.personProfile.currentCompanies, ["星熠智能"]);
  assert.deepEqual(normalized.personProfile.companyRelations.map((relation) => ({
    companyName: relation.companyName,
    relationType: relation.relationType,
    role: relation.role
  })), [
    { companyName: "星熠智能", relationType: "current_role", role: "创始人兼 CEO" },
    { companyName: "星熠智能", relationType: "past_role", role: "创始人兼CEO" },
    { companyName: "星熠", relationType: "current_role", role: "创始人兼CEO" }
  ]);
});

test("postgres entry read store does not rebuild person derived fields", async () => {
  const entry = {
    id: "person_stale",
    type: "人物",
    title: "测试人物",
    sections: { 关联公司: "旧公司" },
    personProfile: {
      currentCompanies: ["旧公司"],
      companyRelations: [{ companyName: "旧公司", relationType: "current_role", role: "CEO" }]
    },
    personFacts: [{
      id: "fact_current",
      factType: "current_role",
      status: "accepted",
      normalizedValue: { organization: "新公司", role: "CEO", isCurrent: true }
    }]
  };
  const store = createPostgresEntryReadStore({
    query: async () => ({ rows: [{ data: entry }] })
  });

  const result = await store.readEntryById("person_stale");

  assert.equal(result.sections.关联公司, "旧公司");
  assert.deepEqual(result.personProfile.currentCompanies, ["旧公司"]);
});

test("industry report hydration reads report table even when entry misses report id", async () => {
  const store = createPostgresIndustryReportStore({
    query: async (sql, params) => {
      assert.match(sql, /wiki_industry_reports/);
      assert.deepEqual(params, ["entry_industry"]);
      return {
        rows: [{
          id: "industry_report_entry_industry",
          entry_id: "entry_industry",
          title: "具身智能行业研究",
          research_template: "industry_overview",
          status: "已发布",
          report_ref: "objects/entries/entry_industry/companyIntro.md",
          report_preview: "# 摘要\n\n预览",
          report_bytes: 1024,
          data: { sourceIds: ["src_1"], sections: { 摘要: "预览" } }
        }]
      };
    },
    entryContentStore: {
      readContent: async (ref) => {
        assert.equal(ref, "objects/entries/entry_industry/companyIntro.md");
        return "# 摘要\n\n完整行业研究正文";
      }
    }
  });

  const hydrated = await store.hydrateIndustryReportEntry({
    id: "entry_industry",
    title: "具身智能行业研究",
    type: "行业",
    status: "已发布",
    summary: "摘要"
  });

  assert.equal(hydrated.companyIntro, "# 摘要\n\n完整行业研究正文");
  assert.equal(hydrated.renderMode, "markdown");
  assert.equal(hydrated.companyIntroRef, "objects/entries/entry_industry/companyIntro.md");
  assert.equal(hydrated.companyIntroBytes, 1024);
  assert.deepEqual(hydrated.sourceIds, ["src_1"]);
});

test("layout repair profile allows legacy report quality warnings during storage", async () => {
  const writes = [];
  const store = createPostgresIndustryReportStore({
    query: async () => ({ rows: [] }),
    entryContentStore: {
      writeContent: async (entryId, relativePath, content) => {
        writes.push({ entryId, relativePath, content });
        return { ref: `objects/entries/${entryId}/${relativePath}`, bytes: Buffer.byteLength(String(content || "")) };
      }
    }
  });

  const result = await store.prepareEntryForStorage({
    id: "entry_legacy_repair",
    title: "旧报告修复",
    type: "行业",
    renderMode: "markdown",
    status: "已发布",
    data: { reportQualityProfile: "layout_repair" },
    companyIntro: `# 摘要\n\n${"旧报告正文。\n\n".repeat(160)}`
  });

  assert.equal(writes.length, 1);
  assert.equal(result.industryReport.data.qualityProfile, "layout_repair");
  assert.equal(result.industryReport.data.legacyWarnings[0].code, "required_sections_missing");
});

test("prospectus storage follows the canonical publication decision for warnings", async () => {
  const store = createPostgresIndustryReportStore({
    query: async () => ({ rows: [] }),
    entryContentStore: {
      writeContent: async (entryId, relativePath, content) => ({
        ref: `objects/entries/${entryId}/${relativePath}`,
        bytes: Buffer.byteLength(String(content || ""))
      })
    }
  });
  const report = buildValidProspectusReport().replace(
    "基本面判断：谨慎",
    "基本面判断：公司增长较快，评级为谨慎观察"
  );

  const result = await store.prepareEntryForStorage({
    id: "entry_prospectus_warning",
    title: "测试公司港股 IPO 招股书解读",
    type: "行业",
    status: "已发布",
    renderMode: "markdown",
    researchTemplate: "prospectus_analysis",
    researchPlan: {
      template: "prospectus_analysis",
      factAudit: { ok: true, findings: [], blockingFindings: [] }
    },
    companyIntro: report
  });

  assert.equal(result.industryReport.data.publicationDecision.approvalBlocked, false);
  assert.equal(result.industryReport.data.publicationDecision.status, "warning");
});

test("prospectus storage still blocks an active fatal fact conflict", async () => {
  const store = createPostgresIndustryReportStore({ query: async () => ({ rows: [] }) });
  const finding = { code: "revenue_conflict", severity: "high", problem: "收入与招股书冲突" };

  await assert.rejects(() => store.prepareEntryForStorage({
    id: "entry_prospectus_blocked",
    title: "测试公司港股 IPO 招股书解读",
    type: "行业",
    status: "已发布",
    renderMode: "markdown",
    researchTemplate: "prospectus_analysis",
    researchPlan: {
      template: "prospectus_analysis",
      factAudit: { ok: false, findings: [finding], blockingFindings: [finding] }
    },
    companyIntro: buildValidProspectusReport()
  }), /收入与招股书冲突/u);
});
