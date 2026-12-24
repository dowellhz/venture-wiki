/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const assert = require("node:assert/strict");

const test = require("node:test");

const { createUsCompanyIngestService } = require("../us-company/ingest-service.js");

const { US_COMPANY_CORE_DETAIL_SECTIONS } = require("../us-company/profile-builder.js");

function createPassthroughComplexProfileService() {
  return {
    enhanceCandidateProfile: async (candidate) => ({
      ...candidate,
      sections: {
        ...(candidate.sections || {}),
        公司简介: candidate.sections?.公司简介 || candidate.oneLinerZh || candidate.descriptionZh || `${candidate.nameEn || candidate.companyName || "US 公司"} 复杂详情。`
      }
    })
  };
}

function atomicStore(store = {}) {
  return {
    commitUsCompanyPublish: async ({ company, sources, versions, fundingBundle, meta }) => {
      const companyResult = await store.upsertUsCompanyRecord(company, meta);
      if (!companyResult?.ok) return companyResult;
      const companyId = companyResult.companyId || company.id;
      const effectiveSources = sources.map((source, index) => ({ ...source, id: `${companyId}:source_${index + 1}` }));
      const effectiveVersions = versions.map((version, index) => ({
        ...version,
        id: `${companyId}:version_${index + 1}`,
        snapshot: { ...version.snapshot, id: companyId }
      }));
      if (store.replaceUsCompanyFundingBundle) await store.replaceUsCompanyFundingBundle(companyId, fundingBundle);
      if (store.replaceUsCompanySupport) await store.replaceUsCompanySupport(companyId, effectiveSources, effectiveVersions);
      return { ok: true, companyId, sources: effectiveSources.length, versions: effectiveVersions.length };
    }
  };
}

test("US ingest cancellation during classification prevents publication even if classifier returns", async () => {
  const controller = new AbortController();
  const reason = new Error("cancel before commit");
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    classifyCompanyDirectory: async () => { controller.abort(reason); return null; },
    usCompanyStore: { commitUsCompanyPublish: async () => assert.fail("cancelled work must not commit") }
  });
  await assert.rejects(service.publishCandidate({ id: "cancelled", nameEn: "Acme" }, {
    signal: controller.signal
  }), (error) => error === reason);
});

test("US company ingest atomically excludes URLs rejected by source correction", async () => {
  let publication = null;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: {
      commitUsCompanyPublish: async (value) => {
        publication = value;
        return { ok: true, companyId: value.company.id, sources: value.sources.length, versions: 1 };
      }
    }
  });
  const rejectedUrl = "https://hadrian.com/";
  const trustedUrl = "https://www.hadrian.co/";

  const result = await service.publishCandidate({
    id: "hadrian",
    nameEn: "Hadrian",
    sourceUrl: rejectedUrl,
    sourceUrls: [rejectedUrl, trustedUrl],
    sourceMaterials: [
      { url: rejectedUrl, title: "The Hadrian Corporation", text: "Unrelated company material long enough to persist." },
      { url: trustedUrl, title: "Hadrian", text: "Hadrian builds automated factories in the United States." }
    ],
    sourceCorrection: { excludedUrls: ["https://hadrian.com"] }
  }, { updatedAt: "2026-08-07T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(publication.company.sourceUrl, "");
  assert.deepEqual(publication.company.sourceUrls, [trustedUrl]);
  assert.deepEqual(publication.sources.map((source) => source.url), [trustedUrl]);
  assert.deepEqual(publication.company.sourceCorrection.excludedUrls, ["https://hadrian.com"]);
});

test("US company ingest service publishes radar candidate into dedicated US store", async () => {
  const calls = [];
  let storedCompany = null;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: atomicStore({
      upsertUsCompanyRecord: async (company) => {
        storedCompany = company;
        calls.push(["company", company.id, company.title, company.usCompanyNative]);
        return { ok: true, companyId: company.id };
      },
      replaceUsCompanySupport: async (companyId, sources, versions) => {
        calls.push(["support", companyId, sources.length, versions.length]);
        return { ok: true };
      }
    })
  });

  const result = await service.publishCandidate({
    id: "candidate_native_1",
    nameEn: "Native AI",
    website: "https://native.ai",
    oneLinerZh: "Native AI 是一家美国创业公司。",
    categoryText: "一级投资领域：人工智能计算基础设施、 GPU计算市场",
    fundingRound: "seed",
    sourceUrl: "https://example.com/native",
    sourceTitle: "Native AI raises seed",
    sourceEvidence: [{ sourceUrl: "https://native.ai", sourceTitle: "Native AI", sourceType: "official_site" }]
  }, { actor: "test", updatedAt: "2026-06-30T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(result.companyId, "candidate_native_1");
  assert.equal(result.sources, 2);
  assert.equal(result.versions, 1);
  assert.deepEqual(calls, [
    ["company", "candidate_native_1", "Native AI", true],
    ["support", "candidate_native_1", 2, 1]
  ]);
  assert.equal(storedCompany.type, "US公司");
  assert.equal(storedCompany.website, "https://native.ai");
  assert.equal(storedCompany.sections["公司简介"], "Native AI 是一家美国创业公司。");
  assert.deepEqual(US_COMPANY_CORE_DETAIL_SECTIONS.filter((name) => !Object.prototype.hasOwnProperty.call(storedCompany.sections, name)), []);
  assert.equal(storedCompany.companyIntroData.basicInfo.公司名称, "Native AI");
  assert.equal(storedCompany.sections.投资领域, "其他 / 未明确领域");
  assert.equal(storedCompany.companyIntroData.basicInfo.所属行业, "其他 / 未明确领域");
  assert.equal(storedCompany.companyIntroData.basicInfo.公司阶段, "种子轮");
  assert.equal(Object.hasOwn(storedCompany.companyIntroData.basicInfo, "英文名"), false);
  assert.equal(Object.hasOwn(storedCompany.companyIntroData.basicInfo, "官网"), false);
  assert.equal(Object.hasOwn(storedCompany.companyIntroData.basicInfo, "总部"), false);
  assert.equal(storedCompany.formattedSections["公司基本信息"].kind, "basicInfoData");
  assert.deepEqual(Object.keys(storedCompany.formattedSections["公司基本信息"].fields), [
    "公司名称",
    "所属行业",
    "公司阶段",
    "官网 / 产品链接"
  ]);
  assert.equal(Array.isArray(storedCompany.fieldEvidence), true);
  assert.equal(storedCompany.timeline.some((item) => /US 公司条目生成/.test(item.text)), true);
});

test("US company ingest keeps a pre-seed stage intact through the full profile pipeline", async () => {
  let storedCompany = null;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: atomicStore({
      upsertUsCompanyRecord: async (company) => {
        storedCompany = company;
        return { ok: true, companyId: company.id };
      }
    })
  });

  const result = await service.publishCandidate({
    id: "candidate_pre_seed",
    nameEn: "Bluecore Energy",
    oneLinerZh: "Bluecore Energy 是一家核能基础设施公司。",
    fundingRound: "pre-seed",
    fundingAmount: "$10M",
    sourceUrl: "https://example.com/bluecore-energy",
    sourceTitle: "Bluecore Energy raises a pre-seed round"
  }, { actor: "test", updatedAt: "2026-07-22T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(storedCompany.companyIntroData.basicInfo.公司阶段, "Pre-Seed轮");
  assert.equal(storedCompany.formattedSections["公司基本信息"].fields.公司阶段, "Pre-Seed轮");
  assert.match(storedCompany.companyIntro, /公司阶段：Pre-Seed轮/);
  assert.doesNotMatch(storedCompany.companyIntro, /公司阶段：d轮/i);
});

test("US company ingest service submits one atomic publication aggregate", async () => {
  const publications = [];
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: {
      commitUsCompanyPublish: async (publication) => {
        publications.push(publication);
        return { ok: true, companyId: "us_atomic", sources: publication.sources.length, versions: publication.versions.length };
      }
    }
  });

  const result = await service.publishCandidate({
    id: "candidate_atomic",
    nameEn: "Atomic AI",
    sourceUrl: "https://example.com/atomic",
    sourceStrength: "strong",
    sourcePublishedAt: "2026-07-01T08:30:00.000Z",
    fundingEvents: [{ date: "2026-07-01", round: "Seed", amount: "$5M", sourceUrl: "https://example.com/atomic" }]
  }, { actor: "test", updatedAt: "2026-07-14T00:00:00.000Z" });

  assert.equal(result.companyId, "us_atomic");
  assert.equal(publications.length, 1);
  assert.equal(publications[0].company.title, "Atomic AI");
  assert.equal(publications[0].sources.length, 1);
  assert.equal(publications[0].sources[0].sourceStrength, "strong");
  assert.equal(publications[0].sources[0].sourceAcquisitionStatus, "accepted");
  assert.equal(publications[0].sources[0].data.sourceStrength, "strong");
  assert.equal(publications[0].sources[0].data.publishedAt, "2026-07-01T08:30:00.000Z");
  assert.equal(publications[0].versions.length, 1);
  assert.equal(Array.isArray(publications[0].fundingBundle.claims), true);
  assert.equal(Array.isArray(publications[0].fundingBundle.canonicalEvents), true);
});

test("US company ingest service persists canonical classification inside the publication aggregate", async () => {
  let publication = null;
  let receivedContext = null;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    classifyCompanyDirectory: async (company, taxonomy, context) => {
      receivedContext = context;
      const matcher = require("../shared/company-investment-category-matcher.js");
      return {
        method: "ai",
        model: "test-model",
        classifiedAt: "2026-07-14T00:00:00.000Z",
        sourceSignature: matcher.getCompanyDirectoryClassificationSignature(company),
        taxonomySignature: matcher.getCompanyDirectoryTaxonomySignature(taxonomy),
        categories: [{ level1: "半导体与硬件", level2: "AI 芯片", confidence: 0.98, reason: "主营推理硬件" }]
      };
    },
    usCompanyStore: {
      commitUsCompanyPublish: async (value) => {
        publication = value;
        return { ok: true, companyId: value.company.id, sources: value.sources.length, versions: value.versions.length };
      }
    }
  });

  const result = await service.publishCandidate({
    id: "positron",
    nameEn: "Positron",
    summary: "为 AI 工作负载提供高能效推理硬件",
    sourceUrl: "https://example.com/positron"
  }, { actor: "test", updatedAt: "2026-07-14T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(receivedContext.candidateMode, "taxonomy");
  assert.equal(publication.company.directoryCategoryClassification.categories[0].level1, "半导体与硬件");
  assert.deepEqual(publication.company.directoryCategoryClassification.evidenceSourceIds, ["positron:source_1"]);
  assert.equal(publication.versions[0].snapshot.directoryCategoryClassification?.categories?.[0]?.level1, "半导体与硬件");
});

test("US company ingest service dedupes equivalent financing rounds", async () => {
  let storedCompany = null;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: atomicStore({
      upsertUsCompanyRecord: async (company) => {
        storedCompany = company;
        return { ok: true, companyId: company.id };
      },
      replaceUsCompanySupport: async () => ({ ok: true })
    })
  });

  const result = await service.publishCandidate({
    id: "candidate_orderful",
    nameEn: "Orderful",
    fundingRound: "Series C",
    fundingAmount: "$35M",
    investors: "Koch Disruptive Technologies, NewRoad Capital",
    fundingEvents: [
      { date: "2026-06-23", round: "Series C", amount: "$35,000,000", investors: "Koch Disruptive Technologies, NewRoad Capital" },
      { date: "2026-06-23T23:07:20.000Z", round: "Series C", amount: "$35M", investors: "Koch Disruptive Technologies, NewRoad Capital" },
      { date: "时间：2026-06-23；轮次：Series C；金额：$35M；投资方：Koch Disruptive Technologies, NewRoad Capital" }
    ]
  }, { actor: "test", updatedAt: "2026-07-01T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(storedCompany.companyIntroData.financing.rounds.length, 1);
  assert.deepEqual(storedCompany.formattedSections["融资历史"].rounds.map((round) => round.round), ["C轮"]);
});
