"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { buildUsCompanySearchIdentityContext } = require("./search-identity-context.js");

function createUsCompanyProfileSourceCompletionService({
  sourceRefreshService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function complete({ company = {}, sources = [], context = {}, force = false } = {}) {
    const decision = evaluateProfileSourceCompletion(company, sources, { force });
    if (!decision.shouldRefresh) {
      return Result.ok({ status: "skipped", reason: decision.reason, company, sources, addedSources: 0 });
    }
    if (!sourceRefreshService?.refreshSources) {
      return Result.fail("US company profile source refresh service is unavailable", {
        status: "unavailable",
        company,
        sources,
        addedSources: 0
      });
    }
    const startedAt = now();
    try {
      const refreshed = await sourceRefreshService.refreshSources({ company, sources, context });
      const result = Result.ok({
        status: "completed",
        reason: decision.reason,
        company: refreshed.company || company,
        sources: refreshed.sources || sources,
        addedSources: Number(refreshed.addedSources || 0),
        searchedQueries: refreshed.searchedQueries || [],
        providerPages: Number(refreshed.providerPages || 0),
        startedAt,
        completedAt: now()
      });
      await audit.record("us_company.profile_sources.completed", {
        actor: context.actor || "US company profile completion",
        companyId: company.id || "",
        companyName: company.title || company.nameEn || company.companyName || "",
        reason: decision.reason,
        addedSources: result.addedSources,
        providerPages: result.providerPages,
        searchedQueries: result.searchedQueries
      }).catch(() => {});
      return result;
    } catch (error) {
      await audit.record("us_company.profile_sources.failed", {
        actor: context.actor || "US company profile completion",
        companyId: company.id || "",
        companyName: company.title || company.nameEn || company.companyName || "",
        reason: error?.message || String(error)
      }).catch(() => {});
      return Result.fail(error, {
        status: "failed",
        reason: decision.reason,
        company,
        sources,
        addedSources: 0,
        startedAt,
        completedAt: now()
      });
    }
  }

  return { complete };
}

function evaluateProfileSourceCompletion(company = {}, sources = [], { force = false } = {}) {
  const identity = buildUsCompanySearchIdentityContext(company);
  if (!identity.name) return { shouldRefresh: false, reason: "missing_company_name" };
  if (!identity.hasDiscriminator) return { shouldRefresh: false, reason: "missing_identity_discriminator" };
  const usableSources = countUsableSources(sources);
  if (usableSources >= 4) return { shouldRefresh: false, reason: "source_coverage_sufficient" };
  const hasPendingIntent = (company.companyProfileQuality?.remediationIntents || [])
    .some((intent) => intent?.status !== "completed" && ["supplement_core_sections", "supplement_field_evidence"].includes(intent?.code));
  const rejectedSources = Array.isArray(company.rejectedSourceAttempts)
    ? company.rejectedSourceAttempts.length
    : Number(company.sourceCrawlSummary?.irrelevant || 0);
  if (force || hasPendingIntent) return { shouldRefresh: true, reason: "pending_profile_remediation" };
  if (usableSources < 3 && rejectedSources >= 2) {
    return { shouldRefresh: true, reason: "ambiguous_sparse_sources" };
  }
  return { shouldRefresh: false, reason: "no_actionable_source_gap" };
}

function countUsableSources(sources = []) {
  const urls = new Set();
  for (const source of Array.isArray(sources) ? sources : []) {
    const url = String(source?.url || source?.sourceUrl || "").trim().toLowerCase();
    const text = String(source?.text || source?.rawText || source?.content || source?.excerpt || "").trim();
    if (!url || !text || source?.blocked === true || source?.sourceRelevant === false) continue;
    urls.add(url.replace(/\/$/, ""));
  }
  return urls.size;
}

module.exports = {
  countUsableSources,
  createUsCompanyProfileSourceCompletionService,
  evaluateProfileSourceCompletion
};
