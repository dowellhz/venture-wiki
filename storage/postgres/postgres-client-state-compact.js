const { compactDraftReviewContext } = require("../../entry/draft-review-context.js");

function compactClientEntry(entry = {}) {
  if (!entry?.id) return null;
  return {
    id: entry.id,
    title: entry.title || "",
    type: entry.type || "",
    status: entry.status || "",
    summary: entry.summary || "",
    companyAliases: Array.isArray(entry.companyAliases) ? entry.companyAliases : [],
    sourceIds: Array.isArray(entry.sourceIds) ? entry.sourceIds : [],
    ingestedAt: entry.ingestedAt || "",
    createdAt: entry.createdAt || "",
    updatedAt: entry.updatedAt || "",
    watch: Boolean(entry.watch),
    renderMode: entry.renderMode || "",
    researchTemplate: entry.researchTemplate || "",
    researchPlan: entry.researchPlan || null,
    companyIntroRef: entry.companyIntroRef || "",
    companyIntroPreview: entry.companyIntroPreview || "",
    companyIntroBytes: Number(entry.companyIntroBytes || 0),
    sections: pickObjectFields(entry.sections, entry.type === "人物"
      ? ["行业分类", "关联公司"]
      : ["投资领域", "公司阶段"]),
    companyIntroData: compactCompanyIntroData(entry.companyIntroData),
    claimSummary: compactClaimSummary(entry.claimSummary),
    personProfile: compactPersonProfile(entry.personProfile),
    directoryCategories: compactDirectoryCategories(entry.directoryCategories),
    directoryCategoryText: entry.directoryCategoryText || "",
    directoryCategoryHash: entry.directoryCategoryHash || "",
    __compact: true
  };
}

function compactDirectoryEntry(entry = {}) {
  if (!entry?.id) return null;
  return {
    id: entry.id,
    title: entry.title || "",
    type: entry.type || "",
    status: entry.status || "",
    summary: entry.summary || "",
    companyAliases: Array.isArray(entry.companyAliases) ? entry.companyAliases : [],
    ingestedAt: entry.ingestedAt || "",
    createdAt: entry.createdAt || "",
    updatedAt: entry.updatedAt || "",
    watch: Boolean(entry.watch),
    renderMode: entry.renderMode || "",
    researchTemplate: entry.researchTemplate || "",
    researchPlan: compactResearchPlan(entry.researchPlan),
    companyIntroRef: entry.companyIntroRef || "",
    companyIntroPreview: entry.companyIntroPreview || "",
    companyIntroBytes: Number(entry.companyIntroBytes || 0),
    sections: pickObjectFields(entry.sections, entry.type === "人物"
      ? ["行业分类", "关联公司"]
      : ["投资领域", "公司阶段"]),
    companyIntroData: compactCompanyIntroData(entry.companyIntroData),
    claimSummary: compactClaimSummary(entry.claimSummary),
    personProfile: compactPersonProfile(entry.personProfile),
    directoryCategories: compactDirectoryCategories(entry.directoryCategories),
    directoryCategoryText: entry.directoryCategoryText || "",
    directoryCategoryHash: entry.directoryCategoryHash || "",
    __compact: true
  };
}

function compactDirectoryDraft(draft = {}) {
  if (!draft?.id) return null;
  return {
    id: draft.id,
    title: draft.title || "",
    type: draft.type || "",
    summary: draft.summary || "",
    status: draft.status || "",
    createdAt: draft.createdAt || "",
    updatedAt: draft.updatedAt || "",
    reviewStatus: draft.reviewStatus || "",
    draftRevision: draft.draftRevision || "",
    quality: compactDraftReviewContext(draft),
    entryId: draft.entryId || "",
    __compact: true
  };
}

function compactClaimSummary(summary = null) {
  if (!summary || typeof summary !== "object") return null;
  return {
    total: Number(summary.total || 0),
    accepted: Number(summary.accepted || 0),
    pending: Number(summary.pending || 0),
    conflicted: Number(summary.conflicted || 0),
    rejected: Number(summary.rejected || 0),
    withSources: Number(summary.withSources || 0),
    withoutSources: Number(summary.withoutSources || 0),
    coverageRatio: Number(summary.coverageRatio || 0),
    reviewRequired: Boolean(summary.reviewRequired)
  };
}

function compactPersonProfile(profile = {}) {
  if (!profile || typeof profile !== "object") return null;
  return {
    dataStatus: profile.dataStatus || "",
    currentTitle: profile.currentTitle || "",
    currentCompanies: Array.isArray(profile.currentCompanies) ? profile.currentCompanies : [],
    industryCategories: Array.isArray(profile.industryCategories) ? profile.industryCategories : [],
    companyRelations: Array.isArray(profile.companyRelations) ? profile.companyRelations.map(compactPersonCompanyRelation) : []
  };
}

function compactPersonCompanyRelation(relation = {}) {
  return {
    companyId: relation.companyId || "",
    companyEntryId: relation.companyEntryId || "",
    companyName: relation.companyName || "",
    companyNames: Array.isArray(relation.companyNames) ? relation.companyNames : [],
    role: relation.role || "",
    relationType: relation.relationType || ""
  };
}

function compactResearchPlan(value = {}) {
  if (!value || typeof value !== "object") return null;
  return {
    engine: value.engine || "",
    template: value.template || "",
    templateLabel: value.templateLabel || "",
    renderMode: value.renderMode || "",
    sourceCount: value.sourceCount || 0,
    quality: value.quality || null
  };
}

function compactCompanyIntroData(value = {}) {
  if (!value || typeof value !== "object") return {};
  return {
    basicInfo: value.basicInfo || {},
    financing: value.financing || null
  };
}

function compactDirectoryCategories(value = []) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => ({
      level1: String(item?.level1 || "").trim(),
      level2: String(item?.level2 || "").trim()
    }))
    .filter((item) => item.level1);
}

function pickObjectFields(value = {}, fields = []) {
  if (!value || typeof value !== "object") return {};
  return fields.reduce((result, field) => {
    if (Object.prototype.hasOwnProperty.call(value, field)) result[field] = value[field];
    return result;
  }, {});
}

module.exports = {
  compactClientEntry,
  compactDirectoryEntry,
  compactDirectoryDraft,
  compactClaimSummary,
  compactPersonProfile,
  compactPersonCompanyRelation,
  compactResearchPlan,
  compactCompanyIntroData,
  compactDirectoryCategories,
  pickObjectFields
};
