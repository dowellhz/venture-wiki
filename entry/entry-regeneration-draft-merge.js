const { mergeProtectedSections, decideTextUpdate } = require("../quality/public.js");

function mergeSupplementedRegenerationDraftData(base = {}, incoming = {}) {
  const mergedSections = mergeProtectedSections(base.selectedSections || {}, incoming.selectedSections || {}, {
    currentFormatted: base.formattedSections || {},
    incomingFormatted: incoming.formattedSections || {}
  });
  const acceptedSectionFields = new Set(mergedSections.decisions
    .filter((item) => item.action === "accept")
    .map((item) => item.field));
  const formattedSections = { ...(base.formattedSections || {}) };
  for (const [key, value] of Object.entries(incoming.formattedSections || {})) {
    if (acceptedSectionFields.has(key) || !formattedSections[key]) formattedSections[key] = value;
  }
  const summaryUpdate = decideTextUpdate("摘要", base.summary || "", incoming.summary || "");
  const companyIntroUpdate = decideTextUpdate("公司简介", base.companyIntro || "", incoming.companyIntro || "");
  return {
    ...base,
    ...incoming,
    summary: summaryUpdate.value || incoming.summary || base.summary || "",
    companyIntro: companyIntroUpdate.value || incoming.companyIntro || base.companyIntro || "",
    companyIntroData: mergeCompanyIntroData(base.companyIntroData, incoming.companyIntroData),
    selectedSections: mergedSections.sections,
    formattedSections,
    fieldEvidence: mergeFieldEvidence(base.fieldEvidence, incoming.fieldEvidence),
    supplementalMergeDecisions: mergedSections.decisions
  };
}

function mergeCompanyIntroData(base = {}, incoming = {}) {
  const hasBase = base && typeof base === "object" && Object.keys(base).length;
  const hasIncoming = incoming && typeof incoming === "object" && Object.keys(incoming).length;
  if (!hasBase) return hasIncoming ? incoming : {};
  if (!hasIncoming) return base;
  return {
    ...base,
    ...Object.fromEntries(Object.entries(incoming).filter(([, value]) => {
      if (Array.isArray(value)) return value.length > 0;
      if (value && typeof value === "object") return Object.keys(value).length > 0;
      return String(value || "").trim();
    }))
  };
}

function mergeFieldEvidence(base = [], incoming = []) {
  const merged = new Map();
  for (const item of [...(Array.isArray(base) ? base : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    const key = String(
      item?.fieldKey
      || item?.field
      || item?.section
      || item?.fieldLabel
      || ""
    ).trim();
    if (!key) continue;
    merged.set(key, item);
  }
  return Array.from(merged.values());
}

module.exports = {
  mergeSupplementedRegenerationDraftData,
  mergeCompanyIntroData,
  mergeFieldEvidence
};
