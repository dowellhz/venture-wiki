const assert = require("node:assert/strict");
const test = require("node:test");
const { createUsCompanyDirectoryService, normalizeStructuredCategory } = require("../us-company/directory-service.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { normalizeCompanyDirectoryClassification } = require("../shared/company-directory-classification.js");

test("US company directory service lists dedicated company records", async () => {
  let fullRecordsRead = false;
  const service = createUsCompanyDirectoryService({
    usCompanyStore: {
      readUsCompanyRecords: async () => {
        fullRecordsRead = true;
        return [];
      },
      readUsCompanyDirectoryRecords: async () => [
        {
          id: "us_beta",
          title: "Beta AI",
          type: "US公司",
          summary: "Beta AI 是一家美国公司。",
          investors: "Example Ventures",
          updatedAt: "2026-06-29T00:00:00.000Z",
          usCompanyStorageVersion: 2
        },
        {
          id: "us_acme",
          title: "Acme AI",
          type: "US公司",
          summary: "Acme AI 是一家美国公司。",
          investors: "Other Capital",
          updatedAt: "2026-06-30T00:00:00.000Z",
          usCompanyStorageVersion: 2
        }
      ]
    }
  });

  const page = await service.listDirectory({ q: "Example", pageSize: "10", sort: "name_asc" });

  assert.equal(page.ok, true);
  assert.equal(page.total, 1);
  assert.equal(page.items[0].nameEn, "Beta AI");
  assert.equal(page.items[0].publishedEntryId, "");
  assert.equal(page.items[0].publishedUsCompanyId, "us_beta");
  assert.equal(page.metrics.total, 2);
  assert.equal(fullRecordsRead, false);
});

test("US company directory delegates pagination and category filtering to the native store", async () => {
  let receivedOptions = null;
  const service = createUsCompanyDirectoryService({
    usCompanyStore: {
      readUsCompanyRecords: async () => [],
      readUsCompanyDirectoryPage: async (options) => {
        receivedOptions = options;
        return {
          records: [{
            id: "us_acme",
            title: "Acme AI",
            directoryProjection: true,
            directoryCategoryText: "AI 与智能化"
          }],
          total: 174,
          metrics: { total: 539, published: 539, linked: 0 },
          categoryFacets: [{ categoryText: "AI 与智能化", count: 174 }],
          pagination: { page: 1, pageSize: 15, pageCount: 12 }
        };
      }
    }
  });

  const page = await service.listDirectory({
    category: "AI 与智能化",
    page: "1",
    pageSize: "15"
  });

  assert.equal(receivedOptions.category, "AI 与智能化");
  assert.equal(page.total, 174);
  assert.equal(page.metrics.total, 539);
  assert.equal(page.items[0].nameEn, "Acme AI");
  assert.equal(page.categoryFacets[0].count, 174);
});

test("US company directory service can read local file-mode entries through injected reader", async () => {
  const service = createUsCompanyDirectoryService({
    usCompanyDirectoryStateReader: {
      readGeneratedUsCompanyEntries: async () => [{
        id: "us_local",
        title: "Local US AI",
        type: "US公司",
        oneLinerZh: "本地 file-mode US 公司。",
        fundingRound: "Seed",
        updatedAt: "2026-07-01T00:00:00.000Z"
      }]
    }
  });

  const page = await service.listDirectory({ pageSize: "10" });

  assert.equal(page.ok, true);
  assert.equal(page.total, 1);
  assert.equal(page.items[0].nameEn, "Local US AI");
  assert.equal(page.items[0].publishedUsCompanyId, "us_local");
});

test("US company directory service falls back to local reader when native store is disabled", async () => {
  let nativeReadCalled = false;
  const service = createUsCompanyDirectoryService({
    usCompanyStore: {
      isEnabled: () => false,
      readUsCompanyRecords: async () => {
        nativeReadCalled = true;
        return [];
      }
    },
    usCompanyDirectoryStateReader: {
      readGeneratedUsCompanyEntries: async () => [{
        id: "us_file_mode",
        title: "File Mode AI",
        type: "US公司",
        updatedAt: "2026-07-01T00:00:00.000Z"
      }]
    }
  });

  const page = await service.listDirectory({ pageSize: "10" });

  assert.equal(page.ok, true);
  assert.equal(page.total, 1);
  assert.equal(page.items[0].nameEn, "File Mode AI");
  assert.equal(nativeReadCalled, false);
});

test("US company directory category parser reads level labels", () => {
  assert.equal(
    normalizeStructuredCategory("一级类目：AI 与智能化； 二级类目：大模型 一级类目：企业服务； 二级类目：ERP"),
    "AI 与智能化"
  );
});

test("US company directory category parser rejects non-canonical free text", () => {
  assert.equal(normalizeStructuredCategory("医疗健康、人工智能、临床数据管理、肿瘤学"), "");
  assert.equal(normalizeStructuredCategory("一级市场"), "");
  assert.equal(normalizeStructuredCategory("法律科技"), "");
});

test("US company directory accepts canonical category from compact store projection", () => {
  const { companyToDirectoryItem } = require("../us-company/directory-service.js");
  const item = companyToDirectoryItem({
    id: "us_projected",
    title: "Projected AI",
    directoryProjection: true,
    directoryCategoryText: "AI 与智能化"
  });

  assert.equal(item.categoryText, "AI 与智能化");
});

test("US company directory item reads persisted canonical classification", () => {
  const { companyToDirectoryItem } = require("../us-company/directory-service.js");
  const company = withClassification({
    id: "us_xcures",
    title: "XCures",
    type: "US公司",
    companyIntroData: {
      basicInfo: { "所属行业": "医疗健康、人工智能、临床数据管理、肿瘤学" }
    }
  }, "医疗健康", "AI 医疗");
  const item = companyToDirectoryItem(company);

  assert.equal(item.categoryText, "医疗健康");
});

test("US company directory uses the confirmed taxonomy child as its investment field", () => {
  const { companyToDirectoryItem } = require("../us-company/directory-service.js");
  const company = withClassification({
    id: "us_antares",
    title: "Antares",
    type: "US公司",
    sections: { 投资领域: "核能" }
  }, "其他", "未明确领域");
  const item = companyToDirectoryItem(company);

  assert.equal(item.categoryText, "其他");
  assert.equal(item.investmentFieldText, "其他 / 未明确领域");
});

test("US company directory item uses structured funding fallbacks", () => {
  const { companyToDirectoryItem } = require("../us-company/directory-service.js");
  const company = withClassification({
    id: "us_xcures",
    title: "XCures",
    type: "US公司",
    companyIntroData: {
      basicInfo: { "官网 / 产品链接": "https://xcures.com", "投资领域": "医疗健康" },
      financing: {
        rounds: [
          { round: "Series A", amount: "$25M", investors: "未披露" },
          { round: "Series B", amount: "$46M", investors: ["Innovius Capital", "iGrow Venture Capital"] }
        ]
      }
    }
  }, "医疗健康", "AI 医疗");
  const item = companyToDirectoryItem(company);

  assert.equal(item.website, "https://xcures.com");
  assert.equal(item.fundingRound, "Series B");
  assert.equal(item.fundingAmount, "$46M");
  assert.equal(item.investors, "Innovius Capital；iGrow Venture Capital");
  assert.equal(item.categoryText, "医疗健康");
});

test("US company directory never infers semantic categories from company prose", () => {
  const { companyToDirectoryItem } = require("../us-company/directory-service.js");
  assert.equal(companyToDirectoryItem({
    id: "us_blue_origin",
    title: "Blue Origin",
    type: "US公司",
    summary: "专注于可重复使用航天技术的航天公司。",
    sections: {
      竞争对手: "银行和金融机构关注商业航天市场。"
    }
  }).categoryText, "其他");
});

function withClassification(company, level1, level2) {
  return {
    ...company,
    directoryCategoryClassification: normalizeCompanyDirectoryClassification({
      method: "ai",
      model: "test-model",
      classifiedAt: "2026-07-14T00:00:00.000Z",
      categories: [{ level1, level2, confidence: 0.95, reason: "主营业务证据" }]
    }, company, investmentFieldTaxonomy, { refreshSignatures: true })
  };
}
