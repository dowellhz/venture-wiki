"use strict";

const { buildUsCompanyProfile, buildUsCompanyRecord } = require("./profile-builder.js");
const { buildAiEnhancedCompany } = require("./profile-rebuild-ai.js");
const { refreshUsCompanyExternalSources } = require("./profile-source-refresh-service.js");
const { traceRebuiltUsCompanySectionState } = require("./profile-rebuild-trace.js");
const {
  chooseLongerArray,
  ensureUsCompanyCoreSectionKeys,
  mergeObjectsPreferExisting,
  mergeObjectsPreferGenerated,
  mergeRebuiltUsCompanySections,
  mergeTargetedUsCompanyAnalysis,
  mergeTimeline,
  overlayCanonicalCompanyIntroData,
  overlayCanonicalFormattedSections,
  profileStats,
  sanitizeExistingCompanyIntroDataForAi,
  stableJson
} = require("./profile-rebuild-merge.js");

async function selectTargets(store, options = {}) {
  const all = await store.readUsCompanyRecords();
  const idSet = new Set((options.ids || []).map(normalizeLookup));
  const nameSet = new Set((options.names || []).map(normalizeLookup));
  const filtered = (all || []).filter((company) => {
    if (!idSet.size && !nameSet.size) return true;
    const id = normalizeLookup(company.id);
    const names = [
      company.title,
      company.nameEn,
      company.companyName
    ].map(normalizeLookup);
    return idSet.has(id) || names.some((name) => nameSet.has(name));
  });
  return options.limit ? filtered.slice(0, options.limit) : filtered;
}

async function rebuildCompany(store, company = {}, options = {}) {
  const targetedAnalysis = Array.isArray(options.targetSections) && options.targetSections.length > 0;
  if (targetedAnalysis && options.refreshSources) {
    throw new Error("Targeted US company analysis does not support source refresh in the same write");
  }
  const current = await store.readUsCompanyById(company.id);
  let sources = await store.readUsCompanySources(company.id);
  const versions = await store.readUsCompanyVersions(company.id, { limit: 20 });
  let sourceCompany = current || company;
  let sourceRefresh = { addedSources: 0 };
  if (options.refreshSources) {
    sourceRefresh = await refreshUsCompanyExternalSources(sourceCompany, sources, options);
    sourceCompany = sourceRefresh.company || sourceCompany;
    sources = sourceRefresh.sources || sources;
  }
  const aiCompany = await buildAiEnhancedCompany(sourceCompany, sources, versions, options);
  const rebuilt = buildUsCompanyRecord(aiCompany, {
    companyId: company.id,
    now: new Date().toISOString(),
    sources,
    versions
  });
  const rebuiltProfile = buildUsCompanyProfile(rebuilt, { sources, versions, referenceCode: current?.referenceCode || "" });
  const existingCompanyIntroDataForMerge = options.ai ? sanitizeExistingCompanyIntroDataForAi(sourceCompany.companyIntroData) : sourceCompany.companyIntroData;
  const mergedSections = options.ai
    ? mergeRebuiltUsCompanySections(rebuiltProfile.sections, sourceCompany.sections)
    : ensureUsCompanyCoreSectionKeys(mergeObjectsPreferExisting(rebuiltProfile.sections, sourceCompany.sections));
  const rawMergedFormattedSections = options.ai
    ? mergeObjectsPreferGenerated(rebuiltProfile.formattedSections, sourceCompany.formattedSections)
    : mergeObjectsPreferExisting(rebuiltProfile.formattedSections, sourceCompany.formattedSections);
  const mergedFormattedSections = overlayCanonicalFormattedSections(
    rebuiltProfile.formattedSections,
    rawMergedFormattedSections
  );
  const rawMergedCompanyIntroData = options.ai
    ? mergeObjectsPreferGenerated(rebuiltProfile.companyIntroData, existingCompanyIntroDataForMerge)
    : mergeObjectsPreferExisting(rebuiltProfile.companyIntroData, existingCompanyIntroDataForMerge);
  const mergedCompanyIntroData = overlayCanonicalCompanyIntroData(
    rebuiltProfile.companyIntroData,
    rawMergedCompanyIntroData
  );
  const rebuiltNext = {
    ...sourceCompany,
    ...rebuilt,
    companyIntro: rebuiltProfile.companyIntro,
    companyIntroData: mergedCompanyIntroData,
    sections: mergedSections,
    formattedSections: mergedFormattedSections,
    fieldEvidence: chooseLongerArray(rebuiltProfile.fieldEvidence, sourceCompany.fieldEvidence),
    timeline: mergeTimeline(sourceCompany.timeline, rebuiltProfile.timeline),
    updatedAt: rebuilt.updatedAt
  };
  const next = targetedAnalysis
    ? mergeTargetedUsCompanyAnalysis(sourceCompany, rebuiltNext, options.targetSections)
    : rebuiltNext;
  await traceRebuiltUsCompanySectionState("profile-built", next, options);
  const beforeStats = profileStats(sourceCompany);
  const afterStats = profileStats(next);
  const changed = stableJson(beforeStats) !== stableJson(afterStats)
    || stableJson(sourceCompany.sections || {}) !== stableJson(next.sections || {})
    || stableJson(sourceCompany.companyIntroData || {}) !== stableJson(next.companyIntroData || {})
    || stableJson(sourceCompany.formattedSections || {}) !== stableJson(next.formattedSections || {})
    || stableJson(sourceCompany.fieldEvidence || []) !== stableJson(next.fieldEvidence || []);
  let versionId = "";
  if (options.execute && changed) {
    if (targetedAnalysis) {
      if (typeof store.recordUsCompanyVersion !== "function") {
        throw new Error("US company version writer required for targeted analysis");
      }
      const version = await store.recordUsCompanyVersion({
        company: current || company,
        actor: options.actor || "scripts/rebuild-us-company-profiles",
        reason: `US 公司定点投资分析前快照：${options.targetSections.join("、")}`,
        source: "us_company_targeted_investment_analysis"
      });
      if (version?.ok !== true) {
        throw new Error(version?.error || `US company version snapshot failed: ${company.id}`);
      }
      versionId = version.id || "";
    }
    const write = await store.upsertUsCompanyRecord(next, {
      companyId: company.id,
      updatedAt: next.updatedAt,
      status: next.status || "已发布"
    });
    if (write?.ok !== true) {
      throw new Error(write?.error || `US company write failed: ${company.id}`);
    }
    if (!targetedAnalysis && typeof store.replaceUsCompanySupport === "function") {
      await store.replaceUsCompanySupport(company.id, sources, [...versions, {
        id: `${company.id}:profile_rebuild_${Date.now()}`,
        versionNo: versions.length + 1,
        snapshot: next,
        reason: "US company profile rebuild",
        actor: "scripts/rebuild-us-company-profiles",
        source: "us_company_profile_rebuild",
        createdAt: next.updatedAt
      }]);
    }
  }
  return {
    id: company.id,
    title: next.title || next.nameEn || next.companyName || "",
    changed,
    versionId,
    remainingTargetSections: (options.targetSections || []).filter((section) => (
      !String(next.sections?.[section] || "").trim()
    )),
    before: beforeStats,
    after: afterStats,
    sourceRefresh
  };
}

function normalizeLookup(value = "") {
  return String(value || "").trim().toLowerCase();
}

module.exports = {
  rebuildCompany,
  selectTargets
};
