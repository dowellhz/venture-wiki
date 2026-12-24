"use strict";

const { applyCompanyProfileProjection } = require("../company/entry-integration-public.js");
const {
  buildCorroboratedClassificationRecovery
} = require("../company/entry-integration-public.js");
const {
  decideTextUpdate,
  mergeProtectedSections
} = require("../quality/public.js");
const { attachEntryClaims } = require("./entry-claims-service.js");

function resolveTargetSections(payload = {}) {
  const fields = payload.targetFields?.length
    ? payload.targetFields
    : payload.remediationPlan?.targetSections;
  return uniqueStrings(fields).map((field) => field.replace(/^sections\./, ""));
}

function constrainRegenerationDraftData({
  entry = {},
  draftData = {},
  targetSections = []
} = {}) {
  const targets = new Set(uniqueStrings(targetSections));
  if (entry.type !== "公司" || !targets.size) return draftData;
  const incomingSections = withStructuredTargetSections(
    draftData.selectedSections,
    draftData.companyIntroData,
    targets
  );
  const sectionMerge = mergeTargetSections(
    entry.sections,
    incomingSections,
    targets,
    entry.formattedSections,
    draftData.formattedSections,
    entry.fieldEvidence
  );
  const companyIntroMerge = mergeFullCompanyIntro({
    baseline: entry.companyIntro,
    incoming: draftData.companyIntro,
    targeted: targets.has("公司简介")
  });
  return {
    ...draftData,
    summary: entry.summary || "",
    companyIntro: companyIntroMerge.value,
    companyIntroData: mergeTargetCompanyIntroData(
      entry.companyIntroData,
      draftData.companyIntroData,
      sectionMerge.acceptedFields
    ),
    selectedSections: sectionMerge.sections,
    formattedSections: mergeTargetObjects(
      entry.formattedSections,
      draftData.formattedSections,
      sectionMerge.acceptedFields
    ),
    fieldEvidence: mergeTargetEvidence(
      entry.fieldEvidence,
      draftData.fieldEvidence,
      sectionMerge.acceptedFields
    ),
    companyProfile: entry.companyProfile || null,
    companyProfileQuality: entry.companyProfileQuality || null,
    targetedMergeDecisions: [
      ...sectionMerge.decisions,
      ...(companyIntroMerge.decision ? [companyIntroMerge.decision] : [])
    ]
  };
}

function constrainPublishedCompanyRemediation({
  baseline = {},
  entry = {},
  targetedSource = null,
  targetSections = [],
  companyTaxonomy = [],
  companyProfileV2Options = {}
} = {}) {
  const targets = new Set(uniqueStrings(targetSections));
  if (entry.type !== "公司" || baseline.type !== "公司" || !targets.size) return entry;
  const source = targetedSource && typeof targetedSource === "object"
    ? targetedSource
    : entry;
  const incomingSections = withStructuredTargetSections(
    source.sections,
    source.companyIntroData,
    targets
  );
  const sectionMerge = mergeTargetSections(
    baseline.sections,
    incomingSections,
    targets,
    baseline.formattedSections,
    source.formattedSections,
    baseline.fieldEvidence
  );
  const companyIntroMerge = mergeFullCompanyIntro({
    baseline: baseline.companyIntro,
    incoming: source.companyIntro,
    targeted: targets.has("公司简介")
  });
  entry.summary = baseline.summary || "";
  entry.companyIntro = companyIntroMerge.value;
  entry.companyIntroData = mergeTargetCompanyIntroData(
    baseline.companyIntroData,
    source.companyIntroData,
    sectionMerge.acceptedFields
  );
  entry.sections = sectionMerge.sections;
  entry.formattedSections = mergeTargetObjects(
    baseline.formattedSections,
    source.formattedSections,
    sectionMerge.acceptedFields
  );
  entry.fieldEvidence = mergeTargetEvidence(
    baseline.fieldEvidence,
    source.fieldEvidence,
    sectionMerge.acceptedFields
  );
  entry.citations = mergeTargetCitations(
    baseline.citations,
    source.citations,
    sectionMerge.acceptedFields
  );
  preserveTargetedRemediationMetadata({
    baseline,
    entry,
    acceptedFields: sectionMerge.acceptedFields
  });
  if (baseline.directoryCategoryClassification) {
    entry.directoryCategoryClassification = clonePlainObject(
      baseline.directoryCategoryClassification
    );
  }
  attachEntryClaims(entry);
  const profiled = applyCompanyProfileProjection(entry, {
    generatedAt: entry.updatedAt || "",
    ...companyProfileV2Options
  });
  entry.companyIdentity = profiled.companyIdentity;
  entry.companyProfile = profiled.companyProfile;
  entry.companyProfileQuality = profiled.companyProfileQuality;
  entry.companyProfileProjection = profiled.companyProfileProjection;
  entry.sections = sectionMerge.sections;
  const classificationRecovery = buildCorroboratedClassificationRecovery(
    entry,
    companyTaxonomy
  );
  if (classificationRecovery) {
    entry.directoryCategoryClassification = classificationRecovery.classification;
  }
  return entry;
}

function mergeFullCompanyIntro({
  baseline = "",
  incoming = "",
  targeted = false
} = {}) {
  const current = String(baseline || "").trim();
  if (!targeted) return { value: current, decision: null };
  const update = decideTextUpdate("完整公司介绍", current, incoming);
  return {
    value: update.value || current,
    decision: update.decision
  };
}

function preserveTargetedRemediationMetadata({
  baseline = {},
  entry = {},
  acceptedFields = new Set()
} = {}) {
  for (const key of TARGETED_REMEDIATION_STABLE_METADATA_KEYS) {
    if (Object.prototype.hasOwnProperty.call(baseline, key)) {
      entry[key] = clonePlainObject(baseline[key]);
    } else {
      delete entry[key];
    }
  }
  const baselineSourceIds = uniqueStrings(baseline.sourceIds);
  entry.sourceIds = acceptedFields.size
    ? uniqueStrings([...baselineSourceIds, ...uniqueStrings(entry.sourceIds)])
    : baselineSourceIds;
}

function mergeTargetSections(
  baselineSections = {},
  incomingSections = {},
  targets = new Set(),
  baselineFormattedSections = {},
  incomingFormattedSections = {},
  baselineEvidence = []
) {
  const targetedIncoming = {};
  for (const target of targets) {
    if (Object.prototype.hasOwnProperty.call(incomingSections || {}, target)) {
      targetedIncoming[target] = incomingSections[target];
    }
  }
  const result = mergeProtectedSections(baselineSections || {}, targetedIncoming, {
    currentFormatted: baselineFormattedSections || {},
    incomingFormatted: incomingFormattedSections || {}
  });
  for (const target of targets) {
    const hasIncomingTarget = Object.prototype.hasOwnProperty.call(incomingSections || {}, target);
    const incoming = String(incomingSections?.[target] || "").trim();
    const decision = result.decisions.find((item) => item.field === target);
    if (
      hasIncomingTarget
      && !incoming
      && isDuplicateBaselineSection(baselineSections, target)
    ) {
      result.sections[target] = "";
      if (decision) {
        decision.action = "accept";
        decision.reason = "targeted_duplicate_clear";
      } else {
        result.decisions.push({
          field: target,
          action: "accept",
          reason: "targeted_duplicate_clear",
          currentLength: String(baselineSections?.[target] || "").trim().length,
          incomingLength: 0
        });
      }
      continue;
    }
    if (
      incoming
      && decision?.action === "reject"
      && decision.reason === "content_shrink"
      && isDuplicateBaselineSection(baselineSections, target)
      && comparableSectionText(incoming) !== comparableSectionText(baselineSections?.[target])
    ) {
      result.sections[target] = incoming;
      decision.action = "accept";
      decision.reason = "targeted_duplicate_rewrite";
    }
    if (!CLEARABLE_WEAK_IDENTITY_SECTIONS.has(target)) continue;
    if (!hasIncomingTarget) continue;
    if (String(incomingSections?.[target] || "").trim()) continue;
    if (!String(baselineSections?.[target] || "").trim()) continue;
    if (!hasOnlyWeakTargetEvidence(baselineEvidence, target)) continue;
    result.sections[target] = "";
    result.decisions.push({
      field: target,
      action: "accept",
      reason: "targeted_weak_identity_clear",
      currentLength: String(baselineSections[target] || "").trim().length,
      incomingLength: 0
    });
  }
  return {
    ...result,
    acceptedFields: new Set(result.decisions
      .filter((decision) => decision.action === "accept" && targets.has(decision.field))
      .map((decision) => decision.field))
  };
}

function isDuplicateBaselineSection(sections = {}, target = "", minLength = 120) {
  const current = comparableSectionText(sections?.[target]);
  if (current.length < minLength) return false;
  return Object.entries(sections || {}).some(([field, value]) => (
    field !== target && comparableSectionText(value) === current
  ));
}

function comparableSectionText(value = "") {
  return String(value || "")
    .replace(/[\s，。；、:：,.!?！？"'“”‘’（）()【】\[\]]+/g, "")
    .toLowerCase();
}

function mergeTargetObjects(baseline = {}, incoming = {}, acceptedFields = new Set()) {
  const result = clonePlainObject(baseline || {});
  for (const field of acceptedFields) {
    if (Object.prototype.hasOwnProperty.call(incoming || {}, field)) {
      result[field] = clonePlainObject(incoming[field]);
    }
  }
  return result;
}

function mergeTargetEvidence(baseline = [], incoming = [], acceptedFields = new Set()) {
  const retained = (Array.isArray(baseline) ? baseline : [])
    .filter((item) => !acceptedFields.has(evidenceField(item)));
  const targeted = (Array.isArray(incoming) ? incoming : [])
    .filter((item) => acceptedFields.has(evidenceField(item)));
  return clonePlainObject([...retained, ...targeted]);
}

function withStructuredTargetSections(sections = {}, companyIntroData = {}, targets = new Set()) {
  const result = { ...(sections || {}) };
  for (const target of targets) {
    if (String(result[target] || "").trim()) continue;
    const structuredValue = structuredTargetValue(companyIntroData, target);
    if (structuredValue) result[target] = structuredValue;
  }
  return result;
}

function mergeTargetCompanyIntroData(baseline = {}, incoming = {}, acceptedFields = new Set()) {
  const result = clonePlainObject(baseline || {});
  if (
    hasAcceptedFinancingField(acceptedFields)
    && Object.prototype.hasOwnProperty.call(incoming || {}, "financing")
  ) {
    result.financing = clonePlainObject(incoming.financing);
  }
  for (const field of acceptedFields) {
    const path = COMPANY_INTRO_TARGET_PATHS[field];
    if (!path) continue;
    const value = readPath(incoming, path);
    if (value === undefined && !CLEARABLE_WEAK_IDENTITY_SECTIONS.has(field)) continue;
    writePath(result, path, value === undefined ? "" : clonePlainObject(value));
  }
  return result;
}

function hasAcceptedFinancingField(acceptedFields = new Set()) {
  return acceptedFields.has("本轮融资") || acceptedFields.has("融资历史");
}

function structuredTargetValue(companyIntroData = {}, field = "") {
  const path = COMPANY_INTRO_TARGET_PATHS[field];
  const value = path ? readPath(companyIntroData, path) : undefined;
  if (field === "经营进展" && value && typeof value === "object") {
    return Object.values(value).map((item) => String(item || "").trim()).filter(Boolean).join(" ");
  }
  if (value && typeof value === "object") return String(value.content || "").trim();
  return String(value || "").trim();
}

function readPath(value = {}, path = []) {
  return path.reduce((current, key) => current?.[key], value);
}

function writePath(target = {}, path = [], value) {
  let current = target;
  for (let index = 0; index < path.length - 1; index += 1) {
    const key = path[index];
    current[key] = current[key] && typeof current[key] === "object"
      ? current[key]
      : {};
    current = current[key];
  }
  current[path[path.length - 1]] = value;
}

function mergeTargetCitations(baseline = {}, incoming = {}, acceptedFields = new Set()) {
  const result = clonePlainObject(baseline || {});
  for (const [key, citation] of Object.entries(incoming || {})) {
    if (!acceptedFields.has(citationField(citation))) continue;
    let nextKey = key;
    let suffix = 1;
    while (Object.prototype.hasOwnProperty.call(result, nextKey)) {
      nextKey = `${key}_remediation_${suffix}`;
      suffix += 1;
    }
    result[nextKey] = { ...clonePlainObject(citation), id: nextKey };
  }
  return result;
}

function evidenceField(item = {}) {
  return String(item?.field || item?.section || item?.fieldKey || item?.fieldLabel || "")
    .replace(/^sections\./, "")
    .trim();
}

function hasOnlyWeakTargetEvidence(evidence = [], target = "") {
  const matches = (Array.isArray(evidence) ? evidence : [])
    .filter((item) => evidenceField(item) === target);
  return matches.length > 0 && matches.every((item) => {
    const status = String(item?.status || "").toLowerCase();
    const sources = Array.isArray(item?.sources) ? item.sources : [];
    const independentSources = sources.filter((source) => (
      source?.sourceTrust !== "current_snapshot"
        && !/^src_current_/i.test(String(source?.sourceId || source?.id || ""))
    ));
    return ["weak", "pending"].includes(status) && independentSources.length === 0;
  });
}

function citationField(citation = {}) {
  return String(citation?.target || citation?.field || citation?.section || "")
    .replace(/^sections\./, "")
    .trim();
}

function uniqueStrings(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  ));
}

function clonePlainObject(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

const COMPANY_INTRO_TARGET_PATHS = Object.freeze({
  公司简介: ["oneLine"],
  公司定位: ["positioning"],
  CEO: ["basicInfo", "CEO"],
  创始团队: ["foundingTeam"],
  产品与服务: ["products"],
  商业模式: ["businessModel"],
  经营进展: ["progress"]
});

const CLEARABLE_WEAK_IDENTITY_SECTIONS = new Set(["CEO", "创始团队"]);

const TARGETED_REMEDIATION_STABLE_METADATA_KEYS = Object.freeze([
  "title",
  "type",
  "status",
  "companyAliases",
  "tags",
  "renderMode",
  "researchTemplate",
  "origin",
  "channel",
  "sourceType",
  "jobOrigin",
  "uploader"
]);

module.exports = {
  constrainPublishedCompanyRemediation,
  constrainRegenerationDraftData,
  mergeTargetCitations,
  resolveTargetSections
};
