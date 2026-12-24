const { compactDraftReviewContext } = require("./draft-review-context.js");
const { isDraftActionable } = require("./draft-actionability-policy.js");

function buildClientStateViewModel(state) {
  const value = state && typeof state === "object" ? state : {};
  const {
    jobs,
    authSessions,
    users,
    lintFindings,
    lintExecutions,
    lintRuns,
    ...clientState
  } = value;
  return clientState;
}

function buildCoreClientStateViewModel(state) {
  const value = buildClientStateViewModel(state);
  const entries = Array.isArray(value.entries) ? value.entries : [];
  const drafts = Array.isArray(value.drafts) ? value.drafts : [];
  const visibleDrafts = drafts.filter((draft) => isDraftActionable(draft));
  const sources = Array.isArray(value.sources) ? value.sources : [];
  const pipeline = Array.isArray(value.pipeline) ? value.pipeline : [];
  return {
    schemaVersion: value.schemaVersion || "",
    entries: entries.map(compactCoreEntry).filter(Boolean),
    drafts: visibleDrafts.map(compactCoreDraft).filter(Boolean),
    sources: [],
    pipeline: [],
    counts: buildCoreCounts(value.counts, { entries, drafts: visibleDrafts, sources, pipeline }),
    companyTaxonomy: Array.isArray(value.companyTaxonomy) ? value.companyTaxonomy : [],
    financingRadar: value.financingRadar || {},
    __core: true
  };
}

function compactCoreEntry(entry = {}) {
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
    researchPlan: compactCoreResearchPlan(entry.researchPlan),
    sections: pickFields(entry.sections, entry.type === "人物"
      ? ["行业分类", "关联公司"]
      : ["投资领域", "公司阶段"]),
    companyIntroData: {
      basicInfo: entry.companyIntroData?.basicInfo || {},
      financing: entry.companyIntroData?.financing || null
    },
    claimSummary: compactClaimSummary(entry.claimSummary),
    personProfile: compactCorePersonProfile(entry.personProfile),
    directoryCategories: compactDirectoryCategories(entry.directoryCategories),
    directoryCategoryText: entry.directoryCategoryText || "",
    directoryCategoryHash: entry.directoryCategoryHash || "",
    __compact: true
  };
}

function buildCoreCounts(counts = null, { entries = [], drafts = [], sources = [], pipeline = [] } = {}) {
  const base = counts && typeof counts === "object" ? { ...counts } : {
    entries: entries.length,
    drafts: drafts.length,
    sources: sources.length,
    pipeline: pipeline.length
  };
  return {
    ...base,
    drafts: drafts.length,
    byType: {
      ...(base.byType && typeof base.byType === "object" ? base.byType : {}),
      ...countEntriesByType(entries)
    }
  };
}

function countEntriesByType(entries = []) {
  return entries.reduce((result, entry) => {
    const type = String(entry?.type || "").trim();
    if (type) result[type] = (result[type] || 0) + 1;
    return result;
  }, {});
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

function compactCorePersonProfile(profile = {}) {
  if (!profile || typeof profile !== "object") return null;
  return {
    dataStatus: profile.dataStatus || "",
    currentTitle: profile.currentTitle || "",
    currentCompanies: Array.isArray(profile.currentCompanies) ? profile.currentCompanies : [],
    industryCategories: Array.isArray(profile.industryCategories) ? profile.industryCategories : [],
    companyRelations: Array.isArray(profile.companyRelations) ? profile.companyRelations.map((relation) => ({
      companyId: relation.companyId || "",
      companyEntryId: relation.companyEntryId || "",
      companyName: relation.companyName || "",
      companyNames: Array.isArray(relation.companyNames) ? relation.companyNames : [],
      role: relation.role || "",
      relationType: relation.relationType || ""
    })) : []
  };
}

function compactCoreDraft(draft = {}) {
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

function compactCoreResearchPlan(value = {}) {
  if (!value || typeof value !== "object") return null;
  return {
    engine: value.engine || "",
    template: value.template || "",
    templateLabel: value.templateLabel || "",
    renderMode: value.renderMode || "",
    sourceCount: value.sourceCount || 0,
    quality: value.quality || null,
    planningMode: value.planningMode || value.planning?.status || "",
    planning: compactResearchPlanning(value.planning),
    queryCoverage: compactCoverage(value.queryCoverage),
    sectionCoverage: compactSectionCoverage(value.sectionCoverage),
    warnings: stringArray(value.warnings, 8, 300),
    blockingReasons: stringArray(value.blockingReasons, 8, 300),
    factFindings: (Array.isArray(value.factFindings) ? value.factFindings : []).slice(0, 8).map((item) => ({
      code: String(item?.code || ""),
      severity: String(item?.severity || ""),
      section: String(item?.section || ""),
      reason: String(item?.reason || "")
    }))
  };
}

function compactResearchPlanning(value = null) {
  if (!value || typeof value !== "object") return null;
  return {
    version: Number(value.version || 0),
    status: value.status || "",
    objective: String(value.objective || "").slice(0, 500),
    decisionSummary: String(value.decisionSummary || "").slice(0, 500),
    questionCount: Array.isArray(value.questions) ? value.questions.length : Number(value.questionCount || 0),
    sectionCount: Array.isArray(value.sections) ? value.sections.length : Number(value.sectionCount || 0),
    queryGroupCount: Array.isArray(value.queryGroups) ? value.queryGroups.length : Number(value.queryGroupCount || 0)
  };
}

function compactCoverage(value = null) {
  if (!value || typeof value !== "object") return null;
  return {
    planned: Number(value.planned || 0),
    completed: Number(value.completed || 0),
    observable: Boolean(value.observable),
    measurement: value.measurement || ""
  };
}

function compactSectionCoverage(value = null) {
  if (!value || typeof value !== "object") return null;
  return {
    total: Number(value.total || 0),
    covered: Number(value.covered || 0),
    sections: (Array.isArray(value.sections) ? value.sections : []).slice(0, 18).map((item) => ({
      sectionId: String(item?.sectionId || ""),
      title: String(item?.title || ""),
      claimRisk: String(item?.claimRisk || ""),
      covered: Boolean(item?.covered)
    }))
  };
}

function stringArray(value, limit, maxLength) {
  return (Array.isArray(value) ? value : [])
    .map((item) => String(item || "").trim().slice(0, maxLength))
    .filter(Boolean)
    .slice(0, limit);
}

function pickFields(value = {}, fields = []) {
  if (!value || typeof value !== "object") return {};
  return fields.reduce((result, field) => {
    if (Object.prototype.hasOwnProperty.call(value, field)) result[field] = value[field];
    return result;
  }, {});
}

module.exports = {
  buildClientStateViewModel,
  buildCoreClientStateViewModel
};
