"use strict";

const {
  buildCompanyLookup,
  inheritIndustryCategories,
  normalizeIndustryCategoryList
} = require("./person-industry-category-backfill.js");
const {
  cleanPublicLinksText,
  normalizeCurrentWorkText,
  personComparableSnapshot,
  stableJson
} = require("./person-profile-cleanup-rules.js");
const {
  backfillLowCoverageJobs,
  buildLowCoverageByPersonId
} = require("./person-low-coverage-backfill.js");

function createPersonQualityBackfillService({ personFactModel, now = defaultNow } = {}) {
  if (!personFactModel) throw new Error("personFactModel is required");

  function backfillPeople(state = {}, { lowCoverageByPersonId = new Map(), companyLookup = buildCompanyLookup([]) } = {}) {
    const entries = Array.isArray(state.entries) ? state.entries : [];
    const summary = createSummary();
    for (const entry of entries) {
      if (entry?.type !== "人物") continue;
      summary.people += 1;
      const before = stableJson(personComparableSnapshot(entry));
      rebuildFactBackedPersonProfile(entry, summary);
      cleanPersonPublicLinks(entry, summary);
      normalizePersonCurrentWork(entry, summary);
      applyLowCoverageMarker(entry, lowCoverageByPersonId, summary);
      normalizePersonIndustryCategories(entry, summary);
      inheritPersonIndustryCategories(entry, companyLookup, summary);
      syncProfileText(entry);
      entry.companyIntro = "";
      const after = stableJson(personComparableSnapshot(entry));
      if (before !== after) recordChangedPerson(entry, summary);
    }
    return summary;
  }

  function rebuildFactBackedPersonProfile(entry, summary) {
    if (!Array.isArray(entry.personFacts) || !entry.personFacts.length) return;
    entry.sections = personFactModel.buildSectionsFromFacts(entry);
    entry.summary = personFactModel.buildProfileSummary(entry) || entry.summary || "";
    entry.personProfile = {
      ...(entry.personProfile || {}),
      ...personFactModel.updateProfileFromFacts(entry)
    };
    summary.rebuiltSections += 1;
  }

  function cleanPersonPublicLinks(entry, summary) {
    const cleanedPublicLinks = cleanPublicLinksText([entry.sections?.公开链接, entry.sections?.外部链接].filter(Boolean).join("\n"));
    if (!cleanedPublicLinks || (cleanedPublicLinks === entry.sections?.公开链接 && cleanedPublicLinks === entry.sections?.外部链接)) return;
    entry.sections = { ...(entry.sections || {}), 公开链接: cleanedPublicLinks, 外部链接: cleanedPublicLinks };
    summary.cleanedPublicLinks += 1;
  }

  function normalizePersonCurrentWork(entry, summary) {
    const normalizedWork = normalizeCurrentWorkText(entry.sections?.工作经历 || "");
    if (!normalizedWork || normalizedWork === entry.sections?.工作经历) return;
    entry.sections = { ...(entry.sections || {}), 工作经历: normalizedWork };
    summary.normalizedCurrentWork += 1;
  }

  function applyLowCoverageMarker(entry, lowCoverageByPersonId, summary) {
    const lowCoverage = lowCoverageByPersonId.get(entry.id);
    if (lowCoverage) {
      entry.personProfile = {
        ...(entry.personProfile || {}),
        coverageStatus: "low_coverage",
        lowCoverage: true,
        lowCoverageReason: `facts=${lowCoverage.facts}`
      };
      summary.lowCoveragePeople += 1;
    } else if (entry.personProfile?.coverageStatus === "low_coverage" && entry.personProfile?.lowCoverage) {
      summary.lowCoveragePeople += 1;
    }
  }

  function normalizePersonIndustryCategories(entry, summary) {
    const normalizedCategories = normalizeIndustryCategoryList(entry.personProfile?.industryCategories || []);
    if (!normalizedCategories.length || stableJson(normalizedCategories) === stableJson(entry.personProfile?.industryCategories || [])) return;
    entry.personProfile = {
      ...(entry.personProfile || {}),
      industryCategories: normalizedCategories,
      industryCategory: normalizedCategories[0]?.level2 || normalizedCategories[0]?.level1 || entry.personProfile?.industryCategory || ""
    };
    summary.normalizedIndustry = (summary.normalizedIndustry || 0) + 1;
  }

  function inheritPersonIndustryCategories(entry, companyLookup, summary) {
    const inheritedCategories = inheritIndustryCategories(entry, companyLookup);
    if (!inheritedCategories.length) return;
    entry.personProfile = {
      ...(entry.personProfile || {}),
      industryCategories: inheritedCategories,
      industryCategory: inheritedCategories[0]?.level2 || inheritedCategories[0]?.level1 || entry.personProfile?.industryCategory || ""
    };
    summary.inheritedIndustry += 1;
  }

  function syncProfileText(entry) {
    entry.personProfile = {
      ...(entry.personProfile || {}),
      profileText: entry.personProfile?.profileText || entry.sections?.人物简介 || entry.summary || ""
    };
  }

  function recordChangedPerson(entry, summary) {
    entry.updatedAt = now();
    summary.changedPeople += 1;
    summary.changedEntries.push(entry);
    if (summary.examples.length < 20) {
      summary.examples.push({
        id: entry.id,
        title: entry.title,
        coverageStatus: entry.personProfile?.coverageStatus || "",
        publicLinks: entry.sections?.公开链接 || "",
        work: entry.sections?.工作经历 || ""
      });
    }
  }

  return {
    backfillPeople,
    backfillLowCoverageJobs: (jobs = []) => backfillLowCoverageJobs(jobs, { now }),
    buildCompanyLookup,
    buildLowCoverageByPersonId
  };
}

function createSummary() {
  const summary = {
    people: 0,
    changedPeople: 0,
    rebuiltSections: 0,
    cleanedPublicLinks: 0,
    normalizedCurrentWork: 0,
    inheritedIndustry: 0,
    lowCoveragePeople: 0,
    examples: []
  };
  Object.defineProperty(summary, "changedEntries", {
    value: [],
    enumerable: false,
    configurable: true
  });
  return summary;
}

function defaultNow() {
  return new Date().toISOString();
}

module.exports = {
  createPersonQualityBackfillService
};
