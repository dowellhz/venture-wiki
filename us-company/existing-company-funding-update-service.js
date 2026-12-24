"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { mergeFundingEvents } = require("./enrichment/funding-event-builder.js");
const { buildUsCompanyVersionSnapshot } = require("./funding/funding-version-service.js");
const { createUsCompanyFundingService } = require("./funding/us-company-funding-service.js");
const { classifyUsCompanySource } = require("./source-classifier.js");
const {
  SOURCE_URL_QUERY_POLICY,
  sourceUrlComparisonKey
} = require("../shared/source-url-identity.js");

const SOURCE_COMPARISON_OPTIONS = Object.freeze({ queryPolicy: SOURCE_URL_QUERY_POLICY.DISCARD });

function createUsCompanyExistingFundingUpdateService({
  store = null,
  enqueueRelationProjection = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const fundingService = createUsCompanyFundingService();
  const audit = createAuditRecorder(appendAuditEvent);

  async function updateFromCandidate(candidate = {}, meta = {}) {
    meta.signal?.throwIfAborted();
    const companyId = String(candidate.linkedEntryId || candidate.existingCompanyId || "").trim();
    if (!companyId) return Result.fail("已有海外公司 id 缺失");
    if (!store?.readUsCompanyById || !store?.commitUsCompanyRadarFundingUpdate) {
      return Result.fail("海外公司融资更新存储不可用");
    }
    const current = await store.readUsCompanyById(companyId);
    if (!current) return Result.fail("匹配的海外公司不存在");
    const incomingEvents = buildCandidateFundingEvents(candidate);
    if (!incomingEvents.length) {
      return Result.ok({ companyId, updated: false, reason: "候选没有带公开来源的结构化融资事件" });
    }
    const fundingEvents = mergeFundingEvents(current.fundingEvents || [], incomingEvents);
    if (fundingEventsEquivalent(current.fundingEvents || [], fundingEvents)) {
      return Result.ok({ companyId, updated: false, reason: "融资事件已存在" });
    }
    const updatedAt = meta.updatedAt || now();
    const source = buildRadarFundingSource(companyId, candidate, incomingEvents[0], updatedAt);
    const companyWithFunding = fundingService.apply({
      ...current,
      fundingEvents,
      sourceUrls: mergeSourceUrls(current.sourceUrls, source?.url),
      sourceMaterials: mergeSourceMaterials(current.sourceMaterials, source),
      updatedAt
    });
    meta.signal?.throwIfAborted();
    const result = await store.commitUsCompanyRadarFundingUpdate({
      company: companyWithFunding,
      source,
      fundingBundle: {
        claims: companyWithFunding.fundingClaims || [],
        canonicalEvents: companyWithFunding.canonicalFundingEvents || [],
        projection: companyWithFunding.fundingProjection || null
      },
      version: {
        snapshot: buildUsCompanyVersionSnapshot(current),
        reason: "海外雷达更新已有公司融资事件",
        actor: meta.actor || "US radar",
        source: "us_company_radar_funding_update",
        createdAt: updatedAt
      },
      meta: {
        companyId,
        updatedAt,
        status: current.status || "已发布"
      }
    });
    if (!result?.ok) return result || Result.fail("海外公司融资更新失败");
    await audit.record("us_company.radar.existing_funding_updated", {
      actor: meta.actor || "US radar",
      candidateId: candidate.id || "",
      companyId,
      companyName: current.title || candidate.nameEn || candidate.companyName || "",
      sourceUrl: source?.url || "",
      fundingEvents: fundingEvents.length
    }).catch(() => {});
    const contentRelations = typeof enqueueRelationProjection === "function"
      ? await enqueueRelationProjection(companyId, {
          actor: meta.actor || "US radar",
          sourceRevision: result.sourceRevision || companyWithFunding.fundingProjection?.sourceRevision || ""
        })
      : null;
    return Result.ok({
      companyId,
      updated: true,
      sourceAdded: Boolean(source),
      fundingEvents: fundingEvents.length,
      ...(contentRelations ? { contentRelations } : {})
    });
  }

  return { updateFromCandidate };
}

function buildCandidateFundingEvents(candidate = {}) {
  const events = Array.isArray(candidate.fundingEvents) ? candidate.fundingEvents : [];
  const fallback = {
    date: candidate.fundingDate || "",
    round: candidate.fundingRound || "",
    amount: candidate.fundingAmount || "",
    investors: candidate.investors || "",
    sourceUrl: candidate.sourceUrl || "",
    sourceTitle: candidate.sourceTitle || "",
    sourceStrength: candidate.sourceStrength || "",
    confidence: candidate.confidence || ""
  };
  return mergeFundingEvents([], [...events, fallback])
    .filter((event) => isPublicUrl(event.sourceUrl) && hasFundingFact(event));
}

function buildRadarFundingSource(companyId, candidate, event, createdAt) {
  const url = String(event?.sourceUrl || candidate.sourceUrl || "").trim();
  if (!isPublicUrl(url)) return null;
  const material = findSourceMaterial(candidate, url);
  const page = {
    url,
    title: event?.sourceTitle || candidate.sourceTitle || url,
    rawText: material?.text || candidate.sourceExcerpt || candidate.sourceSummary || ""
  };
  const classification = classifyUsCompanySource(page);
  return {
    id: `${companyId}:radar_source_${candidate.id || encodeURIComponent(url).slice(-48)}`,
    companyId,
    title: page.title,
    url,
    sourceType: classification.sourceType || "funding_news",
    sourceStrength: event?.sourceStrength || classification.sourceStrength || candidate.sourceStrength || "medium",
    sourceOrigin: "us_company_radar",
    text: page.rawText,
    createdAt
  };
}

function findSourceMaterial(candidate, url) {
  const materials = [
    ...(Array.isArray(candidate.sourceMaterials) ? candidate.sourceMaterials : []),
    ...(Array.isArray(candidate.sourceExcerpts) ? candidate.sourceExcerpts : [])
  ];
  return materials.find((item) => normalizeUrl(item?.sourceUrl || item?.url) === normalizeUrl(url)) || null;
}

function mergeSourceUrls(current, url) {
  return Array.from(new Set([...(Array.isArray(current) ? current : []), url].filter(isPublicUrl)));
}

function mergeSourceMaterials(current, source) {
  const items = Array.isArray(current) ? current : [];
  if (!source?.url) return items;
  const added = {
    sourceUrl: source.url,
    sourceTitle: source.title,
    sourceType: source.sourceType,
    sourceStrength: source.sourceStrength,
    sourceOrigin: source.sourceOrigin,
    text: source.text,
    extractedAt: source.createdAt
  };
  return [added, ...items.filter((item) => normalizeUrl(item?.sourceUrl || item?.url) !== normalizeUrl(source.url))].slice(0, 20);
}

function fundingEventsEquivalent(left, right) {
  return JSON.stringify(mergeFundingEvents([], left)) === JSON.stringify(mergeFundingEvents([], right));
}

function hasFundingFact(event = {}) {
  return [event.amount, event.round, event.date, event.investors]
    .some((value) => Array.isArray(value) ? value.length : String(value || "").trim());
}

function isPublicUrl(value = "") {
  return /^https?:\/\//i.test(String(value || "").trim());
}

function normalizeUrl(value = "") {
  return sourceUrlComparisonKey(value, SOURCE_COMPARISON_OPTIONS);
}

module.exports = {
  buildCandidateFundingEvents,
  createUsCompanyExistingFundingUpdateService,
  fundingEventsEquivalent
};
