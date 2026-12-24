"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  evaluateCompanyProfileQuality
} = require("../shared-company/company-profile-quality-service.js");

const PROFILE_TARGETS = Object.freeze({
  "leadership.ceo": ["sections.CEO", "companyIntroData.basicInfo.CEO", "CEO"],
  "leadership.founders": ["sections.创始团队", "创始团队", "创始人"],
  "business.introduction": ["sections.公司简介", "公司简介", "summary"],
  "business.positioning": ["sections.公司定位", "公司定位"],
  "business.coreBusiness": ["sections.核心业务", "核心业务"],
  "business.products": ["sections.产品与服务", "产品与服务"],
  "business.businessModel": ["sections.商业模式", "商业模式"],
  "business.progress": ["sections.经营进展", "经营进展"],
  "financials.narrative": ["sections.财务与经营数据", "财务与经营数据"],
  "assessment.risks": ["sections.风险与问题", "风险与问题"],
  "assessment.opinion": ["sections.观点", "观点"]
});

function createCompanyProfileLineageRepairService({
  readEntry,
  updateCompanyProfileLineage,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function repairEntry({ entryId, remediationPlan = {}, actor = "公司画像 lineage 修复" } = {}) {
    const entry = await readEntry?.(entryId);
    if (!entry || entry.type !== "公司") return Result.fail("Company entry not found", { entryId });
    const repaired = repairCompanyProfileLineage(entry, remediationPlan.targetFields || []);
    if (!repaired.changed) {
      return Result.ok({
        entryId,
        status: "completed_with_warnings",
        repairedFields: [],
        remainingTargetFields: repaired.remainingTargetFields,
        bodyRegenerated: false
      });
    }
    const written = await updateCompanyProfileLineage?.(entryId, {
      fieldEvidence: repaired.fieldEvidence,
      companyProfile: repaired.companyProfile,
      companyProfileQuality: repaired.companyProfileQuality
    }, { owner: "company.profile_lineage", updatedAt: now() });
    if (written?.ok === false) return Result.fail(written.error || "Lineage write failed", { entryId });
    await audit.record("company.profile_v2.lineage_repaired", {
      actor,
      entryId,
      repairedFields: repaired.repairedFields,
      remainingTargetFields: repaired.remainingTargetFields,
      bodyRegenerated: false
    }).catch(() => {});
    return Result.ok({
      entryId,
      status: repaired.remainingTargetFields.length ? "completed_with_warnings" : "completed",
      repairedFields: repaired.repairedFields,
      remainingTargetFields: repaired.remainingTargetFields,
      bodyRegenerated: false
    });
  }

  return { repairEntry };
}

function repairCompanyProfileLineage(entry = {}, targetFields = []) {
  const profile = structuredCloneValue(entry.companyProfile || {});
  const citations = Object.values(entry.citations || {}).filter(Boolean);
  const requested = normalizeTargetFields(targetFields);
  const repairedFields = [];
  const remainingTargetFields = [];
  for (const target of requested) {
    const field = readProfileField(profile, target);
    if (!field || !String(field.value || "").trim() || field.sourceRefs?.length) continue;
    const sourceRefs = resolveExistingSourceRefs(entry, citations, target);
    if (!sourceRefs.length) {
      remainingTargetFields.push(target);
      continue;
    }
    field.sourceRefs = sourceRefs;
    field.status = field.status === "missing" ? "weak" : (field.status || "weak");
    repairedFields.push(target);
  }
  const fieldEvidence = mergeFieldEvidence(entry.fieldEvidence, repairedFields, profile);
  const companyProfileQuality = evaluateCompanyProfileQuality(profile, entry.sections || {});
  return {
    changed: repairedFields.length > 0,
    repairedFields,
    remainingTargetFields,
    fieldEvidence,
    companyProfile: profile,
    companyProfileQuality: {
      ...(entry.companyProfileQuality || {}),
      ...companyProfileQuality
    }
  };
}

function resolveExistingSourceRefs(entry, citations, profilePath) {
  const targets = new Set(PROFILE_TARGETS[baseProfilePath(profilePath)] || []);
  const evidenceRefs = (Array.isArray(entry.fieldEvidence) ? entry.fieldEvidence : [])
    .filter((item) => targets.has(String(item.fieldKey || item.field || item.section || item.fieldLabel || "")))
    .flatMap((item) => item.sources || item.sourceRefs || [])
    .map(toSourceRef)
    .filter(Boolean);
  const citationRefs = citations
    .filter((citation) => targets.has(String(citation.target || citation.field || citation.section || "")))
    .map(toSourceRef)
    .filter(Boolean);
  return dedupeSourceRefs([...evidenceRefs, ...citationRefs]);
}

function mergeFieldEvidence(values = [], repairedFields = [], profile = {}) {
  const result = Array.isArray(values) ? values.map(structuredCloneValue) : [];
  for (const path of repairedFields) {
    const targets = PROFILE_TARGETS[baseProfilePath(path)] || [];
    const field = readProfileField(profile, path);
    const index = result.findIndex((item) => targets.includes(String(item.fieldKey || item.field || item.section || item.fieldLabel || "")));
    const next = {
      ...(index >= 0 ? result[index] : {}),
      fieldKey: index >= 0 ? (result[index].fieldKey || targets[0] || path) : (targets[0] || path),
      status: field.status || "weak",
      sources: field.sourceRefs || []
    };
    if (index >= 0) result[index] = next;
    else result.push(next);
  }
  return result;
}

function normalizeTargetFields(values = []) {
  return Array.from(new Set((values || []).map(baseProfilePath).filter((path) => PROFILE_TARGETS[path])));
}

function baseProfilePath(value = "") {
  return String(value || "").replace(/\.\d+(?:\.|$).*/, "").trim();
}

function readProfileField(profile, path) {
  return baseProfilePath(path).split(".").reduce((value, key) => value?.[key], profile);
}

function toSourceRef(citation = {}) {
  if (typeof citation === "string") {
    const sourceId = citation.trim();
    return sourceId ? { sourceId } : null;
  }
  const sourceId = String(citation.sourceId || citation.source?.id || "").trim();
  const url = String(citation.url || citation.sourceUrl || citation.source?.url || "").trim();
  if (!sourceId && !url) return null;
  return { ...(sourceId ? { sourceId } : {}), ...(url ? { url } : {}) };
}

function dedupeSourceRefs(values = []) {
  return Array.from(new Map(values.map((item) => [`${item.sourceId || ""}|${item.url || ""}`, item])).values());
}

function structuredCloneValue(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

module.exports = {
  PROFILE_TARGETS,
  createCompanyProfileLineageRepairService,
  repairCompanyProfileLineage
};
