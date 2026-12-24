"use strict";

const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  buildCompanyIdentityProfile
} = require("../shared-company/company-identity-profile.js");
const {
  filterCompanySourcePages
} = require("../shared-company/company-source-identity-service.js");
const {
  rebuildCompanyMaterialText
} = require("./company-material-text-builder.js");

function createCompanyMaterialSourceIdentityService({
  modelAnalysisService = null,
  appendAuditEvent = async () => {},
  minReadableBodyLength = 20
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function filterMaterialSourcePages({
    companyName = "",
    material = {},
    context = {}
  } = {}) {
    if (isUsCompanyRadarMaterial(material)) return material;
    const pages = Array.isArray(material.publicPages) ? material.publicPages : [];
    if (!pages.length) {
      if (material.uploadedText) return material;
      return {
        ...material,
        ...rebuildCompanyMaterialText({ companyName, pages: [] })
      };
    }
    const warnings = [...(material.modelCheckpointWarnings || [])];
    context = { ...context, companyModelCheckpointWarnings: warnings };
    const company = buildCompanyContext(companyName, material);
    const assessments = modelAnalysisService?.classifyCompanySourcePages
      ? await modelAnalysisService.classifyCompanySourcePages(company, pages, {
          ...context,
          actor: context.actor || "首次入库来源主体审校"
        })
      : [];
    const identity = buildCompanyIdentityProfile(company);
    const filtered = filterCompanySourcePages({
      identity,
      pages,
      assessments,
      minReadableBodyLength,
      requireReadableBody: true,
      requireBodyEvidenceQuote: true
    });
    const rebuiltMaterial = rebuildCompanyMaterialText({
      companyName: identity.canonicalName || companyName,
      uploadedText: material.uploadedText,
      pages: filtered.pages
    });
    const result = {
      ...material,
      ...rebuiltMaterial,
      ...(warnings.length ? { modelCheckpointWarnings: structuredClone(warnings) } : {}),
      publicPages: filtered.pages,
      sourceIdentityDecisions: filtered.sourceIdentityDecisions,
      withheldSourceAttempts: mergeSourceAttempts(
        material.withheldSourceAttempts,
        filtered.withheldSourceAttempts
      )
    };
    result.rejectedSourceAttempts = mergeSourceAttempts(
      material.rejectedSourceAttempts,
      filtered.rejectedSourceAttempts
    );
    if (!filtered.rejectedSourceAttempts.length && !filtered.withheldSourceAttempts.length) return result;
    await audit.record("ingest.company.source_entity_filter", {
      actor: context.actor || "首次入库来源主体审校",
      companyName: identity.canonicalName,
      canonicalIdentityKey: identity.canonicalIdentityKey,
      acceptedCount: filtered.pages.length,
      rejected: filtered.rejectedSourceAttempts,
      withheld: filtered.withheldSourceAttempts
    }).catch(() => {});
    return result;
  }

  return { filterMaterialSourcePages };
}

function isUsCompanyRadarMaterial(material = {}) {
  const markers = [
    material.origin,
    material.jobOrigin,
    material.channel,
    material.sourceType,
    material.uploader,
    ...(Array.isArray(material.tags) ? material.tags : [])
  ].map((value) => String(value || "").trim().toLowerCase());
  return markers.some((value) => (
    value === "us"
    || value.includes("us_company")
    || value.includes("us公司")
    || value.includes("us雷达")
  ));
}

function buildCompanyContext(companyName = "", material = {}) {
  const existingEntry = material.existingEntry || {};
  const verifiedBusinessAnchors = Array.isArray(material.companyIdentityContext?.verifiedBusinessAnchors)
    ? material.companyIdentityContext.verifiedBusinessAnchors
    : [];
  const verifiedBusiness = verifiedBusinessAnchors
    .map((anchor) => String(anchor?.value || "").trim())
    .filter(Boolean)
    .join("；");
  const materialSections = material.sections || {};
  return {
    id: material.companyId || existingEntry.id || "",
    title: material.companyName || companyName || existingEntry.title || material.title || "",
    companyName: material.companyName || companyName || "",
    companyAliases: material.companyAliases
      || material.aliases
      || existingEntry.companyAliases
      || existingEntry.aliases
      || [],
    website: material.website || existingEntry.website || existingEntry.companyIdentity?.website || "",
    domain: material.domain || existingEntry.domain || existingEntry.companyIdentity?.domain || "",
    summary: material.summary
      || material.identityContextText
      || material.uploadedText
      || verifiedBusiness
      || "",
    sections: {
      ...materialSections,
      核心业务: materialSections.核心业务
        || verifiedBusiness
        || "",
      产品与服务: materialSections.产品与服务
        || ""
    },
    companyIdentity: existingEntry.companyIdentity
  };
}

function mergeSourceAttempts(previous = [], next = []) {
  const byKey = new Map();
  for (const item of [
    ...(Array.isArray(previous) ? previous : []),
    ...(Array.isArray(next) ? next : [])
  ]) {
    const key = [
      item?.sourceUrl || "",
      item?.reasonCode || "",
      item?.matchedEntity || ""
    ].join("|").toLowerCase();
    if (!key.replace(/\|/g, "")) continue;
    byKey.set(key, item);
  }
  return Array.from(byKey.values()).slice(0, 30);
}

module.exports = {
  buildCompanyContext,
  createCompanyMaterialSourceIdentityService,
  isUsCompanyRadarMaterial,
  mergeRejectedSourceAttempts: mergeSourceAttempts,
  mergeSourceAttempts
};
