"use strict";

const { createHash } = require("node:crypto");
const { normalizeCompanyIntroData } = require("./company-intro-normalizer.js");
const { PROGRESS_SUBSECTIONS } = require("./company-intro-schema-definition.js");

const COMPANY_PROFILE_SCHEMA_VERSION = 2;

function buildCompanyProfileV2(record = {}, {
  origin = "company",
  generatedAt = record.updatedAt || record.updated_at || ""
} = {}) {
  const companyIntroData = normalizeCompanyIntroData(record.companyIntroData || {}, {
    title: record.title || record.nameEn || record.companyName || ""
  });
  const sections = isPlainObject(record.sections) ? record.sections : {};
  const evidence = Array.isArray(record.fieldEvidence) ? record.fieldEvidence : [];
  const basicInfo = companyIntroData.basicInfo || {};
  const canonicalName = cleanText(
    basicInfo["公司名称"]
      || basicInfo.companyName
      || record.title
      || record.nameEn
      || record.companyName
  );
  const website = cleanText(
    record.website
      || basicInfo["官网 / 产品链接"]
      || basicInfo.website
  );
  const profile = {
    schemaVersion: COMPANY_PROFILE_SCHEMA_VERSION,
    sourceRevision: "",
    generatedAt: cleanText(generatedAt),
    origin: cleanText(origin),
    identity: {
      canonicalName,
      legalName: cleanText(record.legalName || basicInfo["法定名称"]),
      aliases: Array.from(new Set([
        ...normalizeStringArray(record.companyAliases),
        ...normalizeStringArray(record.aliases)
      ])),
      website,
      domain: cleanText(record.domain) || domainFromUrl(website),
      headquarters: cleanText(record.headquartersText || basicInfo["总部地址"] || basicInfo.headquarters),
      foundedAt: cleanText(record.foundedAt || basicInfo["成立时间"] || basicInfo.foundedAt),
      canonicalIdentityKey: cleanText(record.canonicalIdentityKey),
      relatedCompanyIds: normalizeStringArray(record.relatedCompanyIds),
      confidence: normalizeConfidence(record.identityConfidence || record.confidence)
    },
    leadership: {
      ceo: profileField(
        record.ceo || basicInfo.CEO || basicInfo.ceo || sections.CEO,
        findEvidence(evidence, ["CEO"], ["companyIntroData.basicInfo.CEO", "sections.CEO"])
      ),
      founders: buildFounderFields(record, evidence)
    },
    business: {
      introduction: profileField(
        sections["公司简介"] || companyIntroData.oneLine?.content || record.summary,
        findEvidence(evidence, ["公司简介", "公司介绍", "摘要"], ["sections.公司简介", "companyIntro", "summary"])
      ),
      positioning: profileField(
        companyIntroData.positioning?.content || sections["公司定位"],
        findEvidence(evidence, ["公司定位"], ["sections.公司定位"])
      ),
      investmentFields: normalizeStringArray(
        sections["投资领域"] || basicInfo["所属行业"] || record.industry
      ),
      coreBusiness: profileField(
        sections["核心业务"],
        findEvidence(evidence, ["核心业务"], ["sections.核心业务"])
      ),
      products: profileField(
        companyIntroData.products?.content || sections["产品与服务"],
        findEvidence(evidence, ["产品与服务"], ["sections.产品与服务"])
      ),
      technologyProductMoat: profileField(
        sections["技术与产品壁垒"],
        findEvidence(evidence, ["技术与产品壁垒"], ["sections.技术与产品壁垒"])
      ),
      businessModel: profileField(
        companyIntroData.businessModel?.content || sections["商业模式"],
        findEvidence(evidence, ["商业模式"], ["sections.商业模式"])
      ),
      progress: profileField(
        progressToText(companyIntroData.progress) || sections["经营进展"],
        findEvidence(evidence, ["经营进展"], ["sections.经营进展"])
      )
    },
    funding: {
      factsVersion: Number(record.fundingFactsVersion || 0),
      claims: Array.isArray(record.fundingClaims) ? record.fundingClaims : [],
      canonicalEvents: Array.isArray(record.canonicalFundingEvents) ? record.canonicalFundingEvents : [],
      projectionRevision: cleanText(record.fundingProjection?.sourceRevision)
    },
    financials: {
      metrics: Array.isArray(record.financialMetrics) ? record.financialMetrics : [],
      narrative: profileField(
        sections["财务与经营数据"],
        findEvidence(evidence, ["财务与经营数据"], ["sections.财务与经营数据"])
      )
    },
    assessment: {
      competitionDifferentiation: profileField(
        sections["竞争格局与差异化"] || sections["竞争对手"],
        findEvidence(
          evidence,
          ["竞争格局与差异化", "竞争对手"],
          ["sections.竞争格局与差异化", "sections.竞争对手"]
        )
      ),
      risks: profileField(
        sections["风险与问题"] || record.risks,
        findEvidence(evidence, ["风险与问题"], ["sections.风险与问题"])
      ),
      opinion: profileField(
        sections["观点"],
        findEvidence(evidence, ["观点"], ["sections.观点"])
      )
    },
    evidence,
    qualityWarnings: normalizeWarnings([
      ...(Array.isArray(record.qualityWarnings) ? record.qualityWarnings : []),
      ...(Array.isArray(record.verificationIssues) ? record.verificationIssues : [])
    ])
  };
  profile.sourceRevision = buildProfileSourceRevision(profile);
  return profile;
}

function profileField(value, evidence = null) {
  const text = cleanText(value);
  if (!text) return null;
  const sources = normalizeSourceRefs(evidence?.sources);
  return {
    value: text,
    status: normalizeProfileStatus(evidence?.status),
    confidence: normalizeConfidence(evidence?.confidence, sources.length ? 0.35 : 0.15),
    sourceRefs: sources,
    updatedAt: cleanText(evidence?.updatedAt)
  };
}

function findEvidence(evidence = [], labels = [], keys = []) {
  const labelSet = new Set(labels.map(cleanText));
  const keySet = new Set(keys.map(cleanText));
  return evidence.find((item) => (
    labelSet.has(cleanText(item?.fieldLabel || item?.label))
      || keySet.has(cleanText(item?.fieldKey || item?.field || item?.section))
  )) || null;
}

function buildFounderFields(record = {}, evidence = []) {
  const companyIntroData = normalizeCompanyIntroData(record.companyIntroData || {}, {
    title: record.title || record.nameEn || record.companyName || ""
  });
  const founders = Array.isArray(record.founders) && record.founders.length
    ? record.founders
    : [companyIntroData.foundingTeam?.content].filter(Boolean);
  const fieldEvidence = findEvidence(evidence, ["创始团队", "创始人"], ["sections.创始团队"]);
  return founders
    .map((founder) => profileField(founder?.name || founder, fieldEvidence))
    .filter(Boolean);
}

function progressToText(progress = {}) {
  if (!isPlainObject(progress)) return cleanText(progress);
  return PROGRESS_SUBSECTIONS
    .filter((section) => !["financialMetrics", "issuesRisks"].includes(section.key))
    .map((section) => {
      const text = cleanText(progress[section.key]);
      return text ? `${section.title}：${text}` : "";
    })
    .filter(Boolean)
    .join(" ");
}

function normalizeSourceRefs(sources = []) {
  const seen = new Set();
  return (Array.isArray(sources) ? sources : []).flatMap((source) => {
    if (!source || typeof source !== "object") return [];
    const item = {
      sourceId: cleanText(source.sourceId || source.id),
      evidenceId: cleanText(source.evidenceId),
      sourceTitle: cleanText(source.sourceTitle || source.title),
      sourcePath: cleanText(source.sourcePath),
      sourceTrust: cleanText(source.sourceTrust),
      url: cleanText(source.url || source.sourceUrl),
      quote: cleanText(source.quote),
      claim: cleanText(source.claim),
      claimPath: cleanText(source.claimPath)
    };
    const key = [item.sourceId, item.evidenceId, item.sourcePath, item.url, item.quote, item.claim].join("|");
    if (!key.replace(/\|/g, "") || seen.has(key)) return [];
    seen.add(key);
    return [item];
  });
}

function normalizeWarnings(values = []) {
  const seen = new Set();
  return values.flatMap((value) => {
    const message = cleanText(value?.message || value?.reason || value);
    if (!message || seen.has(message)) return [];
    seen.add(message);
    return [{
      code: cleanText(value?.code || value?.category),
      severity: cleanText(value?.severity) || "warning",
      message
    }];
  });
}

function normalizeStringArray(value) {
  const values = Array.isArray(value)
    ? value
    : String(value || "").split(/[、,，;；\n]+/);
  return Array.from(new Set(values.map((item) => cleanText(item?.name || item)).filter(Boolean)));
}

function normalizeConfidence(value, fallback = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.min(1, numeric)) : fallback;
}

function normalizeProfileStatus(value = "") {
  const status = cleanText(value).toLowerCase();
  return ["verified", "pending", "conflict"].includes(status) ? status : "weak";
}

function domainFromUrl(value = "") {
  try {
    return new URL(value).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

function buildProfileSourceRevision(profile = {}) {
  const source = {
    ...profile,
    sourceRevision: "",
    generatedAt: ""
  };
  return `company-profile:${COMPANY_PROFILE_SCHEMA_VERSION}:${createHash("sha256")
    .update(stableSerialize(source))
    .digest("hex")
    .slice(0, 24)}`;
}

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

module.exports = {
  COMPANY_PROFILE_SCHEMA_VERSION,
  buildCompanyProfileV2,
  buildProfileSourceRevision,
  findEvidence,
  profileField,
  progressToText
};
