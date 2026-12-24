"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const {
  createProspectusParserService,
  inspectProspectusExtractionQuality,
  inferFilingDate
} = require("../industry-prospectus/prospectus-parser-service.js");
const {
  dedupeExternalSources
} = require("../industry-prospectus/prospectus-external-research-service.js");
const {
  extractProspectusCompanyIdentity,
  filterProspectusExternalSources,
  resolveProspectusSearchIdentity
} = require("../industry-prospectus/prospectus-company-identity-service.js");
const {
  buildParsedProspectus
} = require("./helpers/industry-prospectus-fixtures.js");

test("prospectus parser keeps real pages and accepts a readable Chinese filing", async () => {
  const parsedFixture = buildParsedProspectus();
  const parser = createProspectusParserService({
    documentExtractionService: {
      extractFile: async (payload) => {
        assert.equal(payload.preservePdfPages, true);
        assert.equal(payload.preferDoclingText, true);
        assert.equal(payload.forceFullPageOcr, true);
        assert.equal(payload.extractPdfFigures, false);
        assert.equal(payload.doclingTimeoutMs, 30 * 60 * 1000);
        return Result.ok({
          markdown: parsedFixture.text,
          pageCount: parsedFixture.pageCount,
          engine: "docling",
          fallbackTextEngine: "pdf-parse"
        });
      }
    }
  });

  const result = await parser.parseProspectus({
    filename: "sehk26042906016_c.pdf",
    companyName: "基流科技",
    dataBase64: "pdf"
  });

  assert.equal(result.ok, true);
  assert.equal(result.pages.length, 12);
  assert.equal(result.pages.every((page) => page.synthetic === false), true);
  assert.equal(result.extractionQuality.ok, true);
  assert.equal(result.metadata.companyName, "基流科技");
});

test("prospectus parser identifies the issuer from the cover when company name is blank", async () => {
  const fixture = buildParsedProspectus();
  const parser = createProspectusParserService({
    documentExtractionService: {
      extractFile: async () => Result.ok({
        markdown: fixture.text.replace(
          "## Page 1\n\n",
          "## Page 1\n\nInfrawaves Co., Ltd.\n上海基流科技股份有限公司\n"
        ),
        pageCount: fixture.pageCount,
        engine: "docling"
      })
    }
  });
  const result = await parser.parseProspectus({
    filename: "filing_c.pdf",
    dataBase64: "pdf"
  });

  assert.equal(result.ok, true);
  assert.equal(result.metadata.companyName, "上海基流科技股份有限公司");
  assert.equal(result.metadata.companySearchName, "基流科技");
  assert.equal(result.metadata.submittedCompanyName, "");
  assert.equal(result.metadata.source, "prospectus-cover");
});

test("prospectus parser exposes an identity blocker when issuer recognition fails", async () => {
  const fixture = buildParsedProspectus();
  const parser = createProspectusParserService({
    documentExtractionService: {
      extractFile: async () => Result.ok({
        markdown: fixture.text,
        pageCount: fixture.pageCount,
        engine: "docling"
      })
    }
  });
  const result = await parser.parseProspectus({
    filename: "document.pdf",
    dataBase64: "pdf"
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "prospectus_company_identity_unresolved");
  assert.equal(result.extractionQuality.ok, true);
  assert.equal(result.pages.length, 12);
  assert.match(result.textPreview, /招股书事实/u);
});

test("prospectus extraction rejects broken Chinese text layers and synthetic page maps", () => {
  const quality = inspectProspectusExtractionQuality({
    text: "English text without the Chinese filing content. ".repeat(500),
    pages: Array.from({ length: 8 }, (_, index) => ({
      page: index + 1,
      text: "English text".repeat(400),
      synthetic: true
    })),
    metadata: {
      companyName: "基流科技",
      filename: "filing_c.pdf",
      pageCount: 100
    },
    extraction: {
      pageCount: 100,
      engine: "pdf-parse"
    }
  });

  assert.equal(quality.ok, false);
  assert.match(quality.reason, /中文文本层明显缺失/);
  assert.match(quality.reason, /未保留真实页码映射/);
});

test("prospectus extraction accepts a detected English filing for a Chinese issuer", () => {
  const text = "The Company develops high-speed optical modules for global cloud customers. "
    .repeat(600);
  const quality = inspectProspectusExtractionQuality({
    text,
    pages: Array.from({ length: 20 }, (_, index) => ({
      page: index + 1,
      text,
      synthetic: false
    })),
    metadata: {
      companyName: "中际旭创股份有限公司",
      filename: "prospectus.pdf",
      pageCount: 20
    },
    extraction: {
      pageCount: 20,
      engine: "pdf-parse",
      language: {
        detected: "en",
        expectsChinese: false
      }
    }
  });

  assert.equal(quality.ok, true);
  assert.doesNotMatch(quality.reason, /中文文本层明显缺失/);
});

test("prospectus filing date prefers the HKEX document filename over the accounting cutoff date", () => {
  assert.equal(
    inferFilingDate("截至2025年12月31日止年度", "sehk26042906016_c.pdf"),
    "2026-04-29"
  );
  assert.equal(
    inferFilingDate("文件日期为2026年4月28日", "filing.pdf"),
    "2026-04-28"
  );
});

test("prospectus identity uses the filing cover instead of a user supplied task title", () => {
  const identity = extractProspectusCompanyIdentity([{
    page: 1,
    text: "香港聯合交易所有限公司不負責本文件內容。\nInfrawaves Co., Ltd. 上海基流科技股份有限公司\n（於中國註冊成立）"
  }], "基流招股说明书分析");

  assert.equal(identity.companyName, "上海基流科技股份有限公司");
  assert.equal(identity.companySearchName, "基流科技");
  assert.deepEqual(identity.companyAliases.slice(0, 5), [
    "上海基流科技股份有限公司",
    "基流科技",
    "Infrawaves Co., Ltd.",
    "Infrawaves",
    "基流招股说明书分析"
  ]);
});

test("prospectus identity preserves an explicit company name and reads spaced cover legal names", () => {
  const identity = extractProspectusCompanyIdentity([{
    page: 1,
    text: "Infrawaves Co., Ltd.\n上 海 基 流 科 技 股 份 有 限 公 司\n（於中華人民共和國註冊成立的股份有限公司）"
  }], "基流科技");

  assert.equal(identity.companyName, "基流科技");
  assert.equal(identity.companySearchName, "基流科技");
  assert.equal(identity.chineseLegalName, "上海基流科技股份有限公司");
  assert.equal(identity.englishLegalName, "Infrawaves Co., Ltd.");
  assert.equal(identity.source, "submitted-name+prospectus-cover");
  assert.equal(
    identity.companyAliases.includes("於中華人民共和國註冊成立的股份有限公司"),
    false
  );
});

test("prospectus identity can use a body-derived name", () => {
  const identity = extractProspectusCompanyIdentity(
    [{ page: 1, text: "申请版本" }],
    "",
    "正文识别科技有限公司"
  );
  assert.equal(identity.companyName, "正文识别科技有限公司");
  assert.equal(identity.source, "prospectus-body");
});

test("prospectus external evidence rejects a similarly named company", () => {
  const metadata = {
    companyName: "上海基流科技股份有限公司",
    companySearchName: "基流科技",
    companyAliases: ["基流科技", "Infrawaves"]
  };
  const sources = filterProspectusExternalSources([
    {
      title: "基流科技递表港交所",
      url: "https://example.com/infrawaves"
    },
    {
      title: "硅基流动递表港交所",
      snippet: "Token 服务平台",
      url: "https://example.com/siliconflow"
    }
  ], metadata);

  assert.deepEqual(
    sources.map((source) => source.url),
    ["https://example.com/infrawaves"]
  );
});

test("prospectus search identity uses a simplified brand name and accepts its source spelling", () => {
  const metadata = {
    submittedCompanyName: "深圳市愛德泰科技股份有限公司",
    companyName: "深圳市愛德泰科技股份有限公司",
    companySearchName: "愛德泰科技",
    companyAliases: ["愛德泰科技"]
  };
  const identity = resolveProspectusSearchIdentity(metadata);
  const sources = filterProspectusExternalSources([{
    title: "爱德泰科技发布新产品",
    url: "https://example.com/adtech"
  }], metadata);

  assert.equal(identity.primaryName, "爱德泰科技");
  assert.deepEqual(
    sources.map((source) => source.url),
    ["https://example.com/adtech"]
  );
});

test("prospectus external evidence permits bounded industry context without an issuer alias", () => {
  const sources = filterProspectusExternalSources([{
    title: "全球光通信行业市场研究",
    snippet: "分析产业链、市场规模及竞争格局",
    url: "https://example.com/optical-industry",
    sourceScope: "industry"
  }], {
    companyName: "深圳市愛德泰科技股份有限公司",
    companySearchName: "愛德泰科技"
  });

  assert.deepEqual(
    sources.map((source) => source.url),
    ["https://example.com/optical-industry"]
  );
});

test("prospectus external source deduplication preserves every matched report section", () => {
  const sources = dedupeExternalSources([
    {
      title: "公司官网",
      url: "https://example.com/company",
      lane: "business",
      section: "公司发展历程",
      coverageKey: "company_history",
      artifactType: "official_profile",
      claimIds: ["claim_1"]
    },
    {
      title: "公司官网产品页",
      url: "https://example.com/company",
      lane: "product",
      section: "产品与商业模式",
      coverageKey: "product_business",
      artifactType: "customer_case",
      claimIds: ["claim_2"]
    }
  ]);

  assert.equal(sources.length, 1);
  assert.deepEqual(sources[0].sections, ["公司发展历程", "产品与商业模式"]);
  assert.deepEqual(sources[0].coverageKeys, ["company_history", "product_business"]);
  assert.deepEqual(sources[0].claimIds, ["claim_1", "claim_2"]);
});
