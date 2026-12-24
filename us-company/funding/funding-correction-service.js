"use strict";

const { Result } = require("../../shared/result.js");
const { sourceUrlComparisonKey } = require("../../shared/source-url-identity.js");
const { createUsCompanyFundingService } = require("./us-company-funding-service.js");
const { buildUsCompanyVersionSnapshot } = require("./funding-version-service.js");
const { isCumulativeFundingAmount } = require("../../shared-company/funding/funding-amount-scope.js");

function createUsCompanyFundingCorrectionService({
  store = null,
  enqueueRelationProjection = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const fundingService = createUsCompanyFundingService();

  async function correct(payload = {}, options = {}) {
    const companyId = String(payload.companyId || "").trim();
    if (!companyId) return Result.fail("US company id required");
    if (!store?.readUsCompanyById || !store?.readUsCompanySources) {
      return Result.fail("US company funding correction store required");
    }
    const current = await store.readUsCompanyById(companyId);
    if (!current) return Result.fail("US company not found");
    const events = normalizeCorrectionEvents(payload.fundingEvents);
    const sources = await store.readUsCompanySources(companyId);
    const validation = validateCorrectionEvents(events, sources);
    if (!validation.ok) return validation;
    const updatedAt = options.updatedAt || now();
    const next = buildCorrectedCompany(current, {
      events,
      cumulativeFundingAmount: payload.cumulativeFundingAmount,
      cumulativeFundingEvidence: payload.cumulativeFundingEvidence,
      updatedAt,
      fundingService
    });
    const preview = correctionSummary(current, next);
    if (options.execute !== true) return Result.ok({ companyId, execute: false, preview, company: next });
    if (!store.commitUsCompanyFundingCorrection) {
      return Result.fail("atomic US company funding correction store required");
    }
    const write = await store.commitUsCompanyFundingCorrection({
      company: next,
      fundingBundle: {
        claims: next.fundingClaims || [],
        canonicalEvents: next.canonicalFundingEvents || [],
        projection: next.fundingProjection || null
      },
      version: {
        snapshot: buildUsCompanyVersionSnapshot(current),
        reason: options.reason || "修正累计融资误识别",
        actor: options.actor || "system",
        source: "us_company_funding_correction",
        createdAt: updatedAt
      },
      meta: { companyId, updatedAt, status: current.status || "已发布" }
    });
    if (!write?.ok) return write || Result.fail("US company funding correction failed");
    await appendAuditEvent("us_company.funding.corrected", {
      actor: options.actor || "system",
      companyId,
      companyName: current.title || "",
      cumulativeFundingAmount: next.cumulativeFundingAmount || "",
      beforeEvents: preview.beforeEvents,
      afterEvents: preview.afterEvents,
      sourceRevision: next.fundingProjection?.sourceRevision || ""
    }).catch(() => {});
    const relations = typeof enqueueRelationProjection === "function"
      ? await enqueueRelationProjection(companyId, {
          actor: options.actor || "system",
          sourceRevision: next.fundingProjection?.sourceRevision || ""
        })
      : null;
    return Result.ok({
      companyId,
      execute: true,
      preview,
      versionNo: write.versionNo,
      sourceRevision: write.sourceRevision || next.fundingProjection?.sourceRevision || "",
      ...(relations ? { relations } : {})
    });
  }

  return { correct };
}

function buildCorrectedCompany(current, {
  events,
  cumulativeFundingAmount = "",
  cumulativeFundingEvidence = null,
  updatedAt,
  fundingService
}) {
  const rebuilt = fundingService.apply({
    ...current,
    fundingEvents: events,
    fundingClaims: [],
    canonicalFundingEvents: [],
    fundingProjection: null,
    fundingFactsVersion: 0,
    updatedAt
  }, { importCompanyIntro: false });
  const latest = rebuilt.formattedSections?.["本轮融资"]?.rounds?.[0] || {};
  const cumulative = String(cumulativeFundingAmount || "").trim();
  return {
    ...rebuilt,
    fundingRound: latest.round || "",
    fundingAmount: latest.amount || "",
    fundingDate: latest.date || "",
    investors: latest.investors || latest.equityInvestors || "",
    cumulativeFundingAmount: cumulative,
    cumulativeFundingEvidence: cumulativeFundingEvidence && typeof cumulativeFundingEvidence === "object"
      ? cumulativeFundingEvidence
      : null,
    companyIntroData: {
      ...(rebuilt.companyIntroData || {}),
      financing: {
        ...(rebuilt.companyIntroData?.financing || {}),
        latestRound: latest.round || "",
        amount: latest.amount || "",
        investors: latest.investors || latest.equityInvestors || "",
        rounds: rebuilt.formattedSections?.["融资历史"]?.rounds || [],
        cumulativeAmount: cumulative,
        sourceRevision: rebuilt.fundingProjection?.sourceRevision || ""
      }
    }
  };
}

function normalizeCorrectionEvents(events = []) {
  return (Array.isArray(events) ? events : []).map((event) => ({
    ...event,
    date: String(event?.date || "").trim(),
    round: String(event?.round || "").trim(),
    amount: String(event?.amount || "").trim(),
    sourceUrl: String(event?.sourceUrl || "").trim(),
    sourceTitle: String(event?.sourceTitle || "").trim(),
    sourceStrength: String(event?.sourceStrength || "").trim()
  })).filter((event) => !isCumulativeFundingAmount(event));
}

function validateCorrectionEvents(events = [], sources = []) {
  if (!events.length) return Result.fail("at least one financing round is required");
  const stored = new Set((Array.isArray(sources) ? sources : [])
    .map((source) => sourceUrlComparisonKey(source?.url || source?.sourceUrl || ""))
    .filter(Boolean));
  for (const event of events) {
    if (![event.round, event.amount, event.investors, event.equityInvestors].some(hasValue)) {
      return Result.fail("financing round requires a round, amount, or investor");
    }
    const sourceKey = sourceUrlComparisonKey(event.sourceUrl);
    if (!sourceKey || !stored.has(sourceKey)) {
      return Result.fail(`funding source is not saved for this company: ${event.sourceUrl || "missing URL"}`);
    }
  }
  return Result.ok({ events: events.length });
}

function correctionSummary(current = {}, next = {}) {
  return {
    beforeEvents: Array.isArray(current.canonicalFundingEvents) ? current.canonicalFundingEvents.length : 0,
    afterEvents: Array.isArray(next.canonicalFundingEvents) ? next.canonicalFundingEvents.length : 0,
    cumulativeFundingAmount: next.cumulativeFundingAmount || "",
    rounds: (next.formattedSections?.["融资历史"]?.rounds || []).map(({ date, round, amount }) => ({ date, round, amount }))
  };
}

function hasValue(value) {
  return Array.isArray(value) ? value.length > 0 : Boolean(String(value || "").trim());
}

module.exports = {
  buildCorrectedCompany,
  createUsCompanyFundingCorrectionService,
  normalizeCorrectionEvents,
  validateCorrectionEvents
};
