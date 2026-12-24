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

test("commit duplicate company target drops classifications that no longer match merged content", () => {
  const existing = {
    id: "entry_existing",
    type: "公司",
    status: "已发布",
    title: "示例科技",
    summary: "示例科技提供企业数据服务。",
    sections: { 公司简介: "示例科技提供企业数据服务。" }
  };
  const incoming = {
    id: "entry_new",
    type: "公司",
    status: "已发布",
    title: "示例科技有限公司",
    summary: "示例科技提供企业数据服务和智能分析平台。",
    sections: { 公司简介: "示例科技提供企业数据服务和智能分析平台。" },
    directoryCategoryClassification: {
      method: "ai",
      sourceSignature: getCompanyDirectoryClassificationSignature(existing),
      categories: [{ level1: "企业服务", level2: "数据服务", confidence: 0.95 }]
    }
  };

  const merged = _test.mergeCommittedCompanyEntry(existing, incoming);

  assert.equal(merged.directoryCategoryClassification, undefined);
});

test("duplicate company commit reassigns and merges generated CEO person", () => {
  const existingCompany = {
    id: "entry_existing",
    type: "公司",
    status: "已发布",
    title: "飞捷科思",
    companyAliases: ["飞捷科思智能科技（上海）有限公司"]
  };
  const incomingCompany = {
    id: "entry_new",
    type: "公司",
    status: "已发布",
    title: "飞捷科思",
    companyAliases: ["飞捷科思智能科技（上海）"]
  };
  const existingPerson = {
    id: "person_existing",
    type: "人物",
    status: "已发布",
    title: "张立华",
    sourceIds: ["src_old"],
    personProfile: {
      currentCompanies: ["飞捷科思"],
      companyRelations: [{ companyEntryId: "entry_existing", companyId: "entry_existing", companyName: "飞捷科思", companyNames: ["飞捷科思"], role: "CEO" }]
    },
    sections: { 关联公司: "飞捷科思" }
  };
  const incomingPerson = {
    id: "person_new",
    type: "人物",
    status: "已发布",
    title: "张立华",
    sourceIds: ["src_new"],
    personProfile: {
      currentCompanies: ["飞捷科思"],
      companyRelations: [{ companyEntryId: "entry_new", companyId: "entry_new", companyName: "飞捷科思", companyNames: ["飞捷科思"], role: "CEO" }]
    },
    personFacts: [{ id: "fact_new", value: { companyEntryId: "entry_new", organization: "飞捷科思" }, normalizedValue: { companyEntryId: "entry_new" } }],
    sections: { 关联公司: "飞捷科思" },
    updatedAt: "2026-06-26T15:21:59.000Z"
  };

  const reassigned = _test.reassignRelatedEntryToCommittedCompany(incomingPerson, {
    originalCompany: incomingCompany,
    committedCompany: existingCompany
  });
  const merged = _test.mergeCommittedPersonEntry(existingPerson, reassigned);

  assert.equal(reassigned.personProfile.companyRelations[0].companyEntryId, "entry_existing");
  assert.equal(reassigned.personFacts[0].value.companyEntryId, "entry_existing");
  assert.equal(merged.id, "person_existing");
  assert.deepEqual(merged.sourceIds.sort(), ["src_new", "src_old"]);
  assert.equal(merged.personProfile.companyRelations.length, 1);
});

test("duplicate company commit rewrites source usage to committed entry id", () => {
  const source = { id: "src_new", usedBy: ["entry_new"] };

  const normalized = _test.normalizeSourceUsageForCommittedEntry(source, {
    originalEntryId: "entry_new",
    committedEntryId: "entry_existing"
  });

  assert.deepEqual(normalized.usedBy, ["entry_existing"]);
});

test("entry source ids are not repaired from reverse source usage on read", () => {
  const entries = [{
    id: "entry_recce",
    type: "公司",
    title: "Recce",
    sourceIds: ["src_radar"]
  }];
  const sources = [
    { id: "src_radar", usedBy: ["entry_recce"] },
    { id: "src_current", usedBy: ["entry_recce"] },
    { id: "src_supplement", usedBy: ["entry_recce"] },
    { id: "src_other", usedBy: ["entry_other"] }
  ];

  assert.equal(sources.filter((source) => source.usedBy.includes("entry_recce")).length, 3);

  assert.deepEqual(entries[0].sourceIds, ["src_radar"]);
});

test("speed markdown report hydration reads full report body from content store", async () => {
  const store = createPostgresIndustryReportStore({
    query: async (sql, params) => {
      assert.match(sql, /wiki_industry_reports/);
      assert.deepEqual(params, ["entry_speed"]);
      return {
        rows: [{
          id: "industry_report_entry_speed",
          entry_id: "entry_speed",
          title: "本周投融资速递",
          research_template: "weekly_financing",
          status: "已发布",
          report_ref: "objects/entries/entry_speed/companyIntro.md",
          report_preview: "# 摘要\n\n预览",
          report_bytes: 2048,
          data: { sourceIds: [], sections: {} }
        }]
      };
    },
    entryContentStore: {
      readContent: async (ref) => {
        assert.equal(ref, "objects/entries/entry_speed/companyIntro.md");
        return "# 摘要\n\n完整速递正文";
      }
    }
  });

  const hydrated = await store.hydrateIndustryReportEntry({
    id: "entry_speed",
    title: "本周投融资速递",
    type: "速递",
    renderMode: "markdown",
    status: "已发布",
    summary: "摘要"
  });

  assert.equal(hydrated.companyIntro, "# 摘要\n\n完整速递正文");
  assert.equal(hydrated.renderMode, "markdown");
  assert.equal(hydrated.companyIntroRef, "objects/entries/entry_speed/companyIntro.md");
  assert.equal(hydrated.companyIntroBytes, 2048);
});

test("speed markdown report storage bypasses industry section quality gate", async () => {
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
    id: "entry_speed",
    title: "中美对照",
    type: "速递",
    renderMode: "markdown",
    status: "已发布",
    companyIntro: `# 摘要\n\n${"速递正文，没有行业报告标准章节。\n\n".repeat(300)}`
  });

  assert.equal(writes.length, 1);
  assert.equal(result.entry.companyIntro, undefined);
  assert.equal(result.entry.companyIntroRef, "objects/entries/entry_speed/companyIntro.md");
  assert.equal(result.industryReport.entryId, "entry_speed");
  assert.equal(result.industryReport.reportRef, "objects/entries/entry_speed/companyIntro.md");
});

test("markdown report storage normalizes math block layout before externalizing", async () => {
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

  await store.prepareEntryForStorage({
    id: "entry_math_speed",
    title: "公式速递",
    type: "速递",
    renderMode: "markdown",
    status: "已发布",
    companyIntro: `# 摘要\n\n公式如下 $$J(\\theta)=\\max_\\theta r$$ 后续解释。\n\n${"补充正文。\n\n".repeat(120)}# 参考来源\n\n1. 论文 - https://example.com/paper.pdf`
  });

  assert.equal(writes.length, 1);
  assert.match(writes[0].content, /\n\n\$\$J\(\\theta\)=\\max_\\theta r\$\$\n\n/);
  assert.doesNotMatch(writes[0].content, /如下 \$\$J/);
});

test("entry read store normalizes legacy report dto after hydration", async () => {
  const entry = {
    id: "entry_legacy_industry",
    title: "具身智能行业研究",
    type: "行业",
    status: "已发布",
    summary: "摘要",
    sourceIds: null
  };
  const reportStore = createPostgresIndustryReportStore({
    query: async (sql, params) => {
      assert.match(sql, /wiki_industry_reports/);
      assert.deepEqual(params, ["entry_legacy_industry"]);
      return {
        rows: [{
          id: "industry_report_entry_legacy_industry",
          entry_id: "entry_legacy_industry",
          title: "具身智能行业研究",
          research_template: "industry_overview",
          status: "已发布",
          report_ref: "objects/entries/entry_legacy_industry/companyIntro.md",
          report_preview: "# 摘要\n\n预览",
          report_bytes: 1024,
          data: { sourceIds: ["src_legacy"], sections: { 摘要: "预览" } }
        }]
      };
    },
    entryContentStore: {
      readContent: async () => "# 摘要\n\n完整行业研究正文"
    }
  });
  const readStore = createPostgresEntryReadStore({
    query: async (sql, params) => {
      assert.match(sql, /wiki_entries/);
      assert.deepEqual(params, ["entry_legacy_industry"]);
      return { rows: [{ data: entry }] };
    },
    hydrateIndustryReportEntry: reportStore.hydrateIndustryReportEntry
  });

  const hydrated = await readStore.readEntryById("entry_legacy_industry");

  assert.equal(hydrated.renderMode, "markdown");
  assert.equal(hydrated.industryReportId, "industry_report_entry_legacy_industry");
  assert.equal(hydrated.companyIntro, "# 摘要\n\n完整行业研究正文");
  assert.equal(hydrated.companyIntroRef, "objects/entries/entry_legacy_industry/companyIntro.md");
  assert.deepEqual(hydrated.sourceIds, ["src_legacy"]);
});
