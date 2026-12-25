const assert = require("node:assert/strict");
const test = require("node:test");
const { createUsCompanyDetailService } = require("../us-company/detail-service.js");
const { createUsCompanyRoutes } = require("../us-company/routes.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { normalizeCompanyDirectoryClassification } = require("../shared/company-directory-classification.js");

test("US company detail service reads company with dedicated sources and versions", async () => {
  const calls = [];
  const service = createUsCompanyDetailService({
    usCompanyStore: {
      readUsCompanyById: async (companyId) => {
        calls.push(["company", companyId]);
        return {
          id: "us_1",
          title: "US AI",
          type: "US公司",
          oneLinerZh: "US AI 是一家美国 AI 公司。",
          fundingRound: "Seed",
          fundingAmount: "$12M",
          investors: "Example Ventures",
          fundingDate: "2026-06-30T13:00:43.000Z",
          discoveredAt: "2026-06-29T08:00:00.000Z",
          createdAt: "2026-06-30T09:00:00.000Z",
          enrichmentStatus: "succeeded",
          ingestCompletedAt: "2026-06-30T10:00:00.000Z",
          updatedAt: "2026-06-30T11:00:00.000Z",
          fieldConfidence: [{
            field: "fundingAmount",
            label: "融资金额",
            value: "$12M",
            evidenceCount: 2,
            sourceUrl: "https://example.com/us-ai"
          }]
        };
      },
      readUsCompanySources: async (companyId) => {
        calls.push(["sources", companyId]);
        return [{ id: "source_1", companyId, url: "https://example.com/us-ai" }];
      },
      readUsCompanyVersions: async (companyId, options) => {
        calls.push(["versions", companyId, options.limit]);
        return [{ id: "version_1", companyId, versionNo: 1, reason: "入库发布初版", createdAt: "2026-06-30T10:00:00.000Z" }];
      }
    }
  });

  const detail = await service.readDetail("us_1");

  assert.equal(detail.ok, true);
  assert.equal(detail.company.title, "US AI");
  assert.equal(detail.entry.type, "公司");
  assert.equal(detail.entry.title, "US AI");
  assert.equal(detail.entry.sections["本轮融资"], "时间：2026-06-30；轮次：种子轮；金额：$12M；投资方：Example Ventures");
  assert.deepEqual(detail.entry.timeline.map((item) => item.text), [
    "v1：入库发布初版"
  ]);
  assert.equal(detail.entry.timeline[0].date, "2026-06-30 10:00");
  assert.equal(detail.entry.timeline.some((item) => /\$12M|种子轮|融资/.test(item.text)), false);
  assert.equal(detail.entry.companyIntroData.financing.rounds[0].round, "种子轮");
  assert.equal(detail.entry.companyIntroData.financing.rounds[0].amount, "$12M");
  assert.equal(detail.entry.formattedSections["本轮融资"].kind, "financingData");
  assert.equal(detail.entry.formattedSections["本轮融资"].rounds[0].date, "2026-06-30");
  assert.equal(detail.entry.formattedSections["本轮融资"].rounds[0].round, "种子轮");
  assert.equal(detail.entry.formattedSections["融资历史"].rounds[0].amount, "$12M");
  assert.deepEqual(detail.entry.sourceIds, ["source_1"]);
  assert.equal(detail.entry.fieldEvidence.some((item) => item.fieldLabel === "引用源"), false);
  assert.ok(detail.entry.tags.includes("US"));
  assert.equal(detail.sources.length, 1);
  assert.equal(detail.versions.length, 1);
  assert.deepEqual(calls, [
    ["company", "us_1"],
    ["sources", "us_1"],
    ["versions", "us_1", 20]
  ]);
});

test("US company detail service exposes source evidence rows for detail references", async () => {
  const service = createUsCompanyDetailService({
    usCompanyStore: {
      readUsCompanyById: async () => ({
        id: "us_sources",
        title: "Sourceful AI",
        type: "US公司",
        oneLinerZh: "Sourceful AI 是一家美国 AI 公司。"
      }),
      readUsCompanySources: async () => [
        { id: "source_a", title: "Official site", url: "https://example.com/sourceful" },
        { id: "source_b", title: "Funding news", url: "https://news.example.com/sourceful" }
      ],
      readUsCompanyVersions: async () => []
    }
  });

  const detail = await service.readDetail("us_sources");
  assert.equal(detail.entry.fieldEvidence.some((item) => item.fieldLabel === "引用源"), false);
  assert.equal(detail.entry.sourceIds.length, 2);
  assert.deepEqual(detail.entry.sourceIds, ["source_a", "source_b"]);
});

test("US company detail service returns stable reference code from native company order", async () => {
  let fullRecordsRead = false;
  const service = createUsCompanyDetailService({
    usCompanyStore: {
      readUsCompanyById: async () => ({
        id: "us_c",
        title: "Gamma US",
        type: "US公司"
      }),
      readUsCompanySources: async () => [{ id: "us_c:source_1", url: "https://example.com/gamma" }],
      readUsCompanyVersions: async () => [],
      readUsCompanyReferenceCode: async (id) => id === "us_c" ? "US003" : "",
      readUsCompanyRecords: async () => {
        fullRecordsRead = true;
        return [];
      }
    }
  });

  const detail = await service.readDetail("us_c");

  assert.equal(detail.company.referenceCode, "US003");
  assert.equal(detail.entry.referenceCode, "US003");
  assert.equal(detail.entry.usCompanyReferenceCode, "US003");
  assert.equal(fullRecordsRead, false);
});

test("US company detail service preserves all core section slots after removing placeholder content", async () => {
  const service = createUsCompanyDetailService({
    usCompanyStore: {
      readUsCompanyById: async () => ({
        id: "us_2",
        title: "Placeholder AI",
        type: "US公司",
        sections: {
          CEO: "当前来源未找到与「CEO」相关的可确认信息，需补充材料或人工核验。",
          "核心业务": "提供临床 AI 工作流。"
        }
      }),
      readUsCompanySources: async () => [],
      readUsCompanyVersions: async () => []
    }
  });

  const detail = await service.readDetail("us_2");

  assert.equal(detail.ok, true);
  assert.equal(detail.entry.sections.CEO, "");
  assert.equal(detail.entry.sections["核心业务"], "提供临床 AI 工作流。");
  assert.equal(detail.entry.sections["产品与服务"], "");
  assert.equal(detail.entry.companyIntroData.products.content, "提供临床 AI 工作流。");
});

test("US company detail service returns all core sections plus useful supplemental sections", async () => {
  const service = createUsCompanyDetailService({
    usCompanyStore: {
      readUsCompanyById: async () => ({
        id: "us_directory",
        title: "Directory AI",
        type: "US公司",
        oneLinerZh: "Directory AI 是一家美国 AI 公司。",
        fundingEvents: [{ date: "2026-06-30", round: "Seed", amount: "$12M", sourceUrl: "https://example.com/directory-funding" }],
        sections: {
          公司介绍: "重复介绍",
          CEO: "重复 CEO",
          观点: "重复观点",
          公司定位: "重复定位",
          公司简介: "重复简介",
          创始团队: "重复团队",
          商业模式: "重复商业模式",
          投资领域: "重复投资领域",
          行业地位: "重复行业地位",
          核心业务: "重复核心业务",
          产品与服务: "重复产品",
          经营进展: "重复进展",
          US雷达核验问题: "1. 官网/domain 未核验",
          资料核验问题: "1. 来源不足",
          本轮融资: "时间：2026-06-30；轮次：Seed；金额：$12M",
          竞争对手: "同类公司包括 Example AI。",
          融资历史: "历史融资包括 Seed。"
        }
      }),
      readUsCompanySources: async () => [],
      readUsCompanyVersions: async () => []
    }
  });

  const detail = await service.readDetail("us_directory");

  assert.equal(detail.ok, true);
  assert.deepEqual(Object.keys(detail.entry.sections).slice(0, 14), [
    "公司简介", "公司定位", "投资领域", "CEO", "创始团队", "核心业务", "产品与服务", "经营进展",
    "商业模式", "本轮融资", "融资历史", "财务与经营数据", "风险与问题", "观点"
  ]);
  assert.equal(detail.entry.sections.观点, "重复观点");
  assert.equal(detail.entry.sections.竞争对手, "同类公司包括 Example AI。");
});

test("US company detail service projects canonical directory category into investment section", async () => {
  const company = { id: "us_category", title: "Category AI", type: "US公司" };
  company.directoryCategoryClassification = normalizeCompanyDirectoryClassification({
    method: "manual",
    categories: [{ level1: "AI 与智能化", level2: "AI Infra", confidence: 1 }]
  }, company, investmentFieldTaxonomy, { refreshSignatures: true });
  const service = createUsCompanyDetailService({
    usCompanyStore: {
      readUsCompanyById: async () => company,
      readUsCompanySources: async () => [],
      readUsCompanyVersions: async () => []
    }
  });

  const detail = await service.readDetail("us_category");

  assert.equal(detail.entry.sections["投资领域"], "AI 与智能化 / AI Infra");
  assert.equal(detail.entry.companyIntroData.basicInfo.所属行业, "AI 与智能化 / AI Infra");
});

test("US company detail service keeps investors out of shareholder sections without evidence", async () => {
  const service = createUsCompanyDetailService({
    usCompanyStore: {
      readUsCompanyById: async () => ({
        id: "us_patronus",
        title: "Patronus AI",
        type: "US公司",
        oneLinerZh: "Patronus AI 是一家企业 AI 评测公司。",
        fundingRound: "Series A",
        fundingAmount: "$17M",
        investors: "Example Ventures",
        shareholders: ["Example Ventures"],
        fieldConfidence: [{
          field: "investors",
          label: "投资方",
          value: "Example Ventures",
          evidenceCount: 1,
          sourceUrl: "https://example.com/patronus"
        }],
        sourceEvidence: [{
          field: "investors",
          value: "Example Ventures",
          sourceUrl: "https://example.com/patronus"
        }]
      }),
      readUsCompanySources: async () => [{ id: "source_1", url: "https://example.com/patronus" }],
      readUsCompanyVersions: async () => []
    }
  });

  const detail = await service.readDetail("us_patronus");

  assert.equal(detail.ok, true);
  assert.match(detail.entry.sections["本轮融资"], /投资方：Example Ventures/);
  assert.equal(detail.entry.sections["股东信息"], undefined);
  assert.equal(detail.entry.companyIntroData.ownership, undefined);
  assert.doesNotMatch(detail.entry.companyIntro, /股东/);
});

test("US company detail service renders shareholder section only with shareholder evidence", async () => {
  const service = createUsCompanyDetailService({
    usCompanyStore: {
      readUsCompanyById: async () => ({
        id: "us_patronus",
        title: "Patronus AI",
        type: "US公司",
        shareholders: ["Example Ventures"],
        fieldConfidence: [{
          field: "shareholders",
          label: "股东",
          value: ["Example Ventures"],
          evidenceCount: 1,
          sourceUrl: "https://example.com/patronus-ownership"
        }],
        sourceEvidence: [{
          field: "shareholders",
          value: ["Example Ventures"],
          sourceUrl: "https://example.com/patronus-ownership"
        }]
      }),
      readUsCompanySources: async () => [{ id: "source_1", url: "https://example.com/patronus-ownership" }],
      readUsCompanyVersions: async () => []
    }
  });

  const detail = await service.readDetail("us_patronus");

  assert.equal(detail.ok, true);
  assert.equal(detail.entry.sections["股东信息"], "股东：Example Ventures");
  assert.deepEqual(detail.entry.companyIntroData.ownership.shareholders, ["Example Ventures"]);
});

test("US company routes expose native detail endpoint", async () => {
  const responses = [];
  const routes = createUsCompanyRoutes({
    json: async (_res, payload) => responses.push(payload),
    readBodyJson: async () => ({}),
    readState: async () => ({}),
    writeState: async () => {},
    postgresWikiStore: {
      readUsCompanyById: async (companyId) => ({ id: companyId, title: "Native AI", type: "US公司" }),
      readUsCompanySources: async () => [{ id: "source_1" }],
      readUsCompanyVersions: async () => [{ id: "version_1" }]
    }
  });

  const handled = await routes.handle({ method: "GET" }, {}, new URL("http://local/api/us-company/detail?id=native_1"));

  assert.equal(handled, true);
  assert.equal(responses[0].ok, true);
  assert.equal(responses[0].company.id, "native_1");
  assert.equal(responses[0].entry.title, "Native AI");
  assert.equal(responses[0].entry.type, "公司");
  assert.equal(responses[0].sources.length, 1);
});

test("US company detail never falls back to reading the corpus if reference lookup is unavailable", async () => {
  const service = createUsCompanyDetailService({ usCompanyStore: {
    readUsCompanyById: async id => ({ id, title: "Example", referenceCode: "US099" }),
    readUsCompanyRecords: () => assert.fail("unexpected corpus read")
  } });
  assert.equal((await service.readDetail("us_example")).entry.referenceCode, "US099");
});

test("US detail page projects only its response, preserving core sections, evidence and the full API", async () => {
  const results = [];
  const versionOptions = [];
  const company = {
    id: "us_example", title: "Example", type: "US公司",
    enrichmentModelExecution: { steps: ["debug"] },
    translationProvenance: { labels: ["debug"] },
    sections: { 公司简介: "Example builds tools." }
  };
  const routes = createUsCompanyRoutes({
    json: async (_, payload, status, _headers, requestHeaders) => results.push({ payload, status, requestHeaders }),
    postgresWikiStore: {
      readUsCompanyById: async id => id === company.id ? company : null,
      readUsCompanyReferenceCode: async () => "US007",
      readUsCompanySources: async () => [{ id: "s1", title: "Source", url: "https://example.org" }],
      readUsCompanyVersions: async (_id, options) => {
        versionOptions.push(options);
        return [{ id: "v1", reason: "published", snapshot: { body: "past" }, diff: ["diff"] }];
      }
    }
  });
  const headers = { "accept-encoding": "gzip" };
  for (const query of ["id=us_example&view=page", "id=us_example", "id=missing&view=page"]) {
    await routes.handle({ method: "GET", headers }, {}, new URL("http://local/api/us-company/detail?" + query));
  }
  const [page, full, missing] = results;
  assert.equal(page.status, 200);
  assert.equal(page.requestHeaders, headers);
  assert.equal(missing.status, 404);
  assert.equal(missing.payload.ok, false);
  assert.equal(page.payload.company.referenceCode, "US007");
  assert.deepEqual(page.payload.entry.sections, full.payload.entry.sections);
  assert.deepEqual(page.payload.entry.fieldEvidence, full.payload.entry.fieldEvidence);
  assert.deepEqual(page.payload.sources, full.payload.sources);
  assert.deepEqual(versionOptions, [{ limit: 20, metadataOnly: true }, { limit: 20, metadataOnly: false }]);
  assert.deepEqual(page.payload.versions, [{ id: "v1", reason: "published" }]);
  assert.equal(full.payload.versions[0].snapshot.body, "past");
  assert.deepEqual(full.payload.entry.enrichmentModelExecution, company.enrichmentModelExecution);
  assert.deepEqual(full.payload.entry.translationProvenance, company.translationProvenance);
  assert.equal(full.payload.entry.sources.length, 1);
  for (const field of ["enrichmentModelExecution", "translationProvenance", "companyProfile", "sources", "versions"]) {
    assert.equal(field in page.payload.entry, false);
    assert.equal(field in page.payload.company, false);
  }
});

test("overseas details let funding queries release their connections and retry only a timed-out read", async () => {
  const funding = Promise.withResolvers(), calls = [];
  const service = createUsCompanyDetailService({
    usCompanyStore: {
      readUsCompanyById: async id => { calls.push("company"); return { id, title: "Example" }; },
      readUsCompanyFundingBundle: () => { calls.push("funding"); return funding.promise; },
      readUsCompanySources: async () => { calls.push("sources"); return [{ id: "s" }]; },
      readUsCompanyVersions: async () => {
        const first = !calls.includes("versions");
        calls.push("versions");
        if (first) throw Object.assign(new Error("pool"), { postgresFailure: "acquire_timeout" });
        return [{ id: "v" }];
      },
      readUsCompanyReferenceCode: async () => { calls.push("code"); return "US123"; }
    }
  });
  const result = service.readDetail("c");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["company", "funding", "sources"]);
  funding.resolve(null);
  const detail = await result;
  assert.equal(detail.entry.referenceCode, "US123");
  assert.equal(detail.versions[0].id, "v");
  assert.equal(detail.sources[0].id, "s");
  assert.deepEqual(calls, ["company", "funding", "sources", "versions", "code", "versions"]);
});
