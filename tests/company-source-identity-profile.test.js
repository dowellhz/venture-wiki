"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCompanyIdentityProfile,
  buildRelatedCompanyIds,
  identitiesCanBeRelated
} = require("../shared-company/company-identity-profile.js");
const {
  evaluateCompanySourceIdentity,
  filterCompanySourcePages
} = require("../shared-company/company-source-identity-service.js");
const {
  createCompanyMaterialSourceIdentityService,
  isUsCompanyRadarMaterial
} = require("../company/company-material-source-identity-service.js");
const {
  createSourceRelevanceService
} = require("../us-company/enrichment/source-relevance-service.js");
const {
  classifyUsCompanySource,
  hostname
} = require("../us-company/source-classifier.js");
const {
  extractCompanyNameFromFundingTitle,
  normalizeText
} = require("../us-company/candidate-utils.js");
const {
  buildSourceRecord
} = require("../ingest-pipeline/source-draft-builder.js");
const {
  normalizeUsCompanyRadarCandidateResult
} = require("../us-company/ai/radar-normalizer.js");
const {
  applyCompanyProfileProjection
} = require("../company/company-profile-adapter.js");
const {
  applyUsCompanyProfileProjection
} = require("../us-company/us-company-profile-adapter.js");

test("CompanyIdentityProfile uses official domain as stable cross-library identity key", () => {
  const chinese = buildCompanyIdentityProfile({
    title: "想象力科技",
    website: "https://www.imagi.ai",
    aliases: ["Imagi"]
  });
  const overseas = buildCompanyIdentityProfile({
    nameEn: "Imagi Labs",
    domain: "imagi.ai",
    companyAliases: ["Imagi"]
  });
  assert.equal(chinese.canonicalIdentityKey, overseas.canonicalIdentityKey);
  assert.equal(chinese.identityKeyBasis, "official_domain");
  assert.deepEqual(buildRelatedCompanyIds(chinese, [{ id: "us_1", ...overseas }]), ["us_1"]);
});

test("CompanyIdentityProfile lets evidence-reconciled top-level website replace stale identity snapshots", () => {
  const identity = buildCompanyIdentityProfile({
    title: "Obsidian Security",
    website: "https://www.obsidiansecurity.com",
    domain: "studio-obsidian.com",
    companyIdentity: {
      canonicalName: "Obsidian Security",
      website: "https://studio-obsidian.com",
      domain: "studio-obsidian.com"
    },
    companyProfile: {
      identity: {
        website: "https://studio-obsidian.com",
        domain: "studio-obsidian.com"
      }
    }
  });

  assert.equal(identity.website, "https://www.obsidiansecurity.com");
  assert.equal(identity.domain, "obsidiansecurity.com");
});

test("Ropedia, Moa Technology and Etched cross-library links are idempotent without merging records", () => {
  for (const [name, domain] of [
    ["Ropedia", "ropedia.example"],
    ["Moa Technology", "moatechnology.example"],
    ["Etched", "etched.example"]
  ]) {
    const identity = buildCompanyIdentityProfile({ title: name, website: `https://${domain}` });
    const candidates = [{ id: `us_${name}`, nameEn: name, domain }];
    const once = buildRelatedCompanyIds(identity, candidates);
    const twice = buildRelatedCompanyIds({ ...identity, relatedCompanyIds: once }, candidates);
    assert.deepEqual(twice, once);
    assert.deepEqual(once, [`us_${name}`]);
    assert.equal(candidates.length, 1);
  }
});

test("Chinese and overseas adapters project related ids while retaining both records", () => {
  const chinese = applyCompanyProfileProjection({
    id: "entry_etched",
    title: "Etched",
    type: "公司",
    website: "https://etched.example",
    sections: {}
  }, {
    relatedCompanies: [{ id: "us_etched", nameEn: "Etched", domain: "etched.example" }]
  });
  const overseas = applyUsCompanyProfileProjection({
    id: "us_etched",
    nameEn: "Etched",
    domain: "etched.example",
    sections: {}
  }, {
    relatedCompanies: [{ id: "entry_etched", title: "Etched", website: "https://etched.example" }]
  });
  assert.deepEqual(chinese.relatedCompanyIds, ["us_etched"]);
  assert.deepEqual(overseas.relatedCompanyIds, ["entry_etched"]);
  assert.equal(chinese.title, "Etched");
  assert.equal(overseas.nameEn, "Etched");
});

test("same normalized name without domain does not auto-link libraries", () => {
  const left = buildCompanyIdentityProfile({ title: "Arrakis" });
  const right = buildCompanyIdentityProfile({ nameEn: "Arrakis" });
  assert.equal(left.canonicalIdentityKey, right.canonicalIdentityKey);
  assert.equal(identitiesCanBeRelated(left, right), false);
  assert.equal(identitiesCanBeRelated(left, right, {
    sameEntity: true,
    confidence: 0.95,
    evidenceUrls: ["https://arrakis.example/about"]
  }), true);
});

test("Reformed BrandArk mismatch is excluded but retained as a nonblocking attempt", () => {
  const result = filterCompanySourcePages({
    identity: buildCompanyIdentityProfile({ nameEn: "Reformed", domain: "reformed.ai" }),
    pages: [
      { url: "https://reformed.ai/about", title: "Reformed AI", rawText: "Reformed AI builds an enterprise automation platform." },
      { url: "https://brandark.example/reformed", title: "BrandArk 品牌方舟", rawText: "BrandArk 品牌方舟是一家品牌媒体公司。" }
    ],
    assessments: [
      { index: 0, relevant: true, confidence: 0.99, reason: "目标公司官网", evidenceQuote: "Reformed AI builds an enterprise automation platform." },
      { index: 1, relevant: false, confidence: 0.98, reason: "品牌媒体内容，不是目标 AI 公司", matchedEntity: "BrandArk 品牌方舟" }
    ]
  });
  assert.deepEqual(result.pages.map((page) => page.url), ["https://reformed.ai/about"]);
  assert.equal(result.rejectedSourceAttempts[0].blocking, false);
  assert.equal(result.rejectedSourceAttempts[0].reasonCode, "explicit_entity_mismatch");
  assert.equal(result.rejectedSourceAttempts[0].matchedEntity, "BrandArk 品牌方舟");
});

test("Imagi ambiguous source is retained for audit but withheld from generation", () => {
  const decision = evaluateCompanySourceIdentity({
    identity: buildCompanyIdentityProfile({ nameEn: "Imagi", domain: "imagi.ai" }),
    source: { url: "https://news.example/imagi", title: "Imagi update" },
    assessment: { relevant: false, confidence: 0.55, reason: "无法区分同名主体" }
  });
  assert.equal(decision.decision, "unknown");
  const filtered = filterCompanySourcePages({
    identity: buildCompanyIdentityProfile({ nameEn: "Imagi", domain: "imagi.ai" }),
    pages: [{ url: "https://news.example/imagi", title: "Imagi update" }],
    assessments: [{ index: 0, relevant: false, confidence: 0.55, reason: "无法区分同名主体" }]
  });
  assert.equal(filtered.pages.length, 0);
  assert.deepEqual(filtered.rejectedSourceAttempts, []);
  assert.equal(filtered.withheldSourceAttempts.length, 1);
  assert.equal(filtered.withheldSourceAttempts[0].decision, "unknown");
});

test("Arrakis Finance is rejected for industrial AI while its official domain is accepted", () => {
  const identity = buildCompanyIdentityProfile({
    nameEn: "Arrakis Industrial AI",
    website: "https://arrakis-industrial.example"
  });
  const official = evaluateCompanySourceIdentity({
    identity,
    source: {
      url: "https://arrakis-industrial.example/product",
      rawText: "Arrakis Industrial AI provides factory optimization software."
    }
  });
  const finance = evaluateCompanySourceIdentity({
    identity,
    source: { url: "https://arrakis.finance" },
    assessment: {
      sameEntity: false,
      confidence: 0.99,
      matchedEntity: "Arrakis Finance",
      reason: "DeFi 流动性管理协议，不是工业 AI 公司"
    }
  });
  assert.equal(official.reasonCode, "official_domain_match");
  assert.equal(finance.decision, "rejected");
});

test("first Chinese ingest keeps only confirmed pages and audits rejected and withheld attempts", async () => {
  const audits = [];
  const service = createCompanyMaterialSourceIdentityService({
    modelAnalysisService: {
      classifyCompanySourcePages: async () => [
        { index: 0, relevant: true, confidence: 0.99, reason: "官网", evidenceQuote: "想象力科技提供面向青少年的编程教育产品与课程服务。" },
        { index: 1, relevant: false, confidence: 0.97, reason: "香港动画公司，不是教育科技主体" },
        { index: 2, relevant: false, confidence: 0.5, reason: "证据不足" }
      ]
    },
    appendAuditEvent: async (...args) => audits.push(args)
  });
  const result = await service.filterMaterialSourcePages({
    companyName: "想象力科技",
    material: {
      companyName: "想象力科技",
      website: "https://imagi.ai",
      publicPages: [
        { url: "https://imagi.ai/about", title: "官网", rawText: "想象力科技提供面向青少年的编程教育产品与课程服务。" },
        { url: "https://imagi.com.hk", title: "Imagi 香港动画公司", rawText: "Imagi 香港动画公司长期制作并发行面向儿童观众的动画电影。" },
        { url: "https://news.example/imagi", title: "Imagi", rawText: "Imagi 发布了新的产品消息，但主体信息不足。" }
      ]
    }
  });
  assert.deepEqual(result.publicPages.map((page) => page.url), ["https://imagi.ai/about"]);
  assert.equal(result.rejectedSourceAttempts[0].sourceUrl, "https://imagi.com.hk");
  assert.equal(result.withheldSourceAttempts[0].sourceUrl, "https://news.example/imagi");
  assert.equal(audits[0][0], "ingest.company.source_entity_filter");
});

test("published source-backed business context disambiguates an update source", async () => {
  let reviewedCompany = null;
  const pageText = "Biota develops RapidTest and MagnaPrep for rapid PFAS environmental testing.";
  const service = createCompanyMaterialSourceIdentityService({
    modelAnalysisService: {
      classifyCompanySourcePages: async (company) => {
        reviewedCompany = company;
        return [{
          index: 0,
          relevant: true,
          confidence: 0.95,
          reason: "网页业务与已验证的 PFAS 环境检测主体一致",
          evidenceQuote: "rapid PFAS environmental testing"
        }];
      }
    }
  });
  const result = await service.filterMaterialSourcePages({
    companyName: "Biota",
    material: {
      companyIdentityContext: {
        verifiedBusinessAnchors: [{
          value: "环境诊断科技研发商，专注于 PFAS 永久化学品快速检测技术",
          status: "verified",
          sourceUrl: "https://example.com/biota-pfas",
          evidenceQuote: "Biota develops rapid PFAS testing technologies."
        }]
      },
      existingEntry: {
        id: "entry_biota",
        title: "Biota",
        type: "公司",
        status: "已发布"
      },
      publicPages: [{
        url: "https://news.example/biota-pfas",
        title: "Biota PFAS testing",
        rawText: pageText
      }]
    }
  });

  assert.match(reviewedCompany.summary, /PFAS 永久化学品快速检测/);
  assert.match(reviewedCompany.sections.核心业务, /PFAS 永久化学品快速检测/);
  assert.deepEqual(result.publicPages.map((page) => page.url), ["https://news.example/biota-pfas"]);
});

test("first Chinese ingest fails safe when semantic source review is unavailable", async () => {
  const service = createCompanyMaterialSourceIdentityService();
  const result = await service.filterMaterialSourcePages({
    companyName: "超导智能",
    material: {
      companyName: "超导智能",
      text: "搜索摘要：深圳市超导智能有限公司成立于2020年。",
      publicPages: [{
        url: "https://aiqicha.baidu.com/company_detail_32245986841617?t=0",
        title: "深圳市超导智能有限公司",
        searchSummary: "深圳市超导智能有限公司成立于2020年。"
      }]
    }
  });

  assert.deepEqual(result.publicPages, []);
  assert.equal(result.withheldSourceAttempts.length, 1);
  assert.equal(result.requireSourceVerification, true);
  assert.doesNotMatch(result.text, /深圳市超导智能有限公司|t=0/);
});

test("first Chinese ingest fails safe when public text has no reviewable page", async () => {
  const service = createCompanyMaterialSourceIdentityService();
  const result = await service.filterMaterialSourcePages({
    companyName: "超导智能",
    material: {
      companyName: "超导智能",
      text: "深圳市超导智能有限公司成立于2020年。",
      sourcePriority: "public-only",
      publicPages: []
    }
  });

  assert.equal(result.requireSourceVerification, true);
  assert.doesNotMatch(result.text, /深圳市超导智能有限公司/);
});

test("Chinese source identity filter does not intercept US radar materials", async () => {
  const service = createCompanyMaterialSourceIdentityService();
  const material = {
    companyName: "Omen AI",
    text: "Omen AI raised a Series A financing round.",
    sourceType: "US公司雷达",
    publicPages: []
  };
  const result = await service.filterMaterialSourcePages({ companyName: "Omen AI", material });

  assert.equal(isUsCompanyRadarMaterial(material), true);
  assert.equal(result, material);
});

test("overseas page selection honors structured entity mismatch and preserves ambiguity", () => {
  const service = createSourceRelevanceService({
    classifyUsCompanySource,
    extractCompanyNameFromFundingTitle,
    hostname,
    normalizeText
  });
  const candidate = { nameEn: "Reformed", domain: "reformed.ai" };
  const mismatch = { url: "https://example.org/reformed-church", title: "Reformed Church" };
  const ambiguous = { url: "https://news.example/reformed", title: "Reformed company update" };
  const aiPatch = {
    confidence: 0.9,
    sourceIdentityAssessments: [
      { url: mismatch.url, sameEntity: false, confidence: 0.98, matchedEntity: "Reformed Church", reason: "其他实体" },
      { url: ambiguous.url, sameEntity: false, confidence: 0.55, reason: "不确定" }
    ]
  };
  assert.equal(service.isCandidateRelevantPage(candidate, mismatch, aiPatch, candidate), false);
  assert.equal(service.evaluateCandidatePageIdentity(candidate, mismatch, aiPatch).decision, "rejected");
  assert.equal(service.evaluateCandidatePageIdentity(candidate, ambiguous, aiPatch).decision, "unknown");
  assert.equal(service.isCandidateRelevantPage(candidate, ambiguous, aiPatch, candidate), true);
});

test("ingest source record preserves rejected source attempts without archiving the company", () => {
  const rejectedSourceAttempts = [{
    sourceUrl: "https://games.example/imagi",
    reasonCode: "explicit_entity_mismatch",
    reason: "同名游戏",
    blocking: false
  }];
  const source = buildSourceRecord({
    sourceId: "source_1",
    material: {
      title: "Imagi 公开资料",
      text: "目标公司资料",
      publicPages: [{ url: "https://imagi.ai/about" }],
      rejectedSourceAttempts
    },
    options: { sourceType: "互联网检索", uploader: "test", channel: "test" },
    analysis: {},
    summary: "summary",
    cleanedText: "目标公司资料",
    createdAt: "2026-07-25T00:00:00.000Z"
  });
  assert.deepEqual(source.rejectedSourceAttempts, rejectedSourceAttempts);
  assert.equal(source.publicPages.length, 1);
  assert.equal(source.status, undefined);
});

test("overseas AI normalizer preserves bounded per-page identity assessments", () => {
  const normalized = normalizeUsCompanyRadarCandidateResult({
    nameEn: "Arrakis",
    isTargetOperatingCompany: true,
    sourceIdentityAssessments: [{
      url: "https://other.example/arrakis",
      sameEntity: false,
      confidence: 2,
      matchedEntity: "Arrakis Game",
      reason: "同名游戏页面"
    }]
  });
  assert.deepEqual(normalized.sourceIdentityAssessments, [{
    url: "https://other.example/arrakis",
    sameEntity: false,
    confidence: 1,
    matchedEntity: "Arrakis Game",
    reason: "同名游戏页面"
  }]);
});
