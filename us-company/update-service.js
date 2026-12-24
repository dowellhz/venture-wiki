"use strict";

const { Result } = require("../shared/result.js");
const { getCompanyDirectoryClassificationSignature } = require("../shared/company-investment-category-matcher.js");
const { buildUsCompanyVersionSnapshot } = require("./funding/funding-version-service.js");
const { createUsCompanyFundingService } = require("./funding/us-company-funding-service.js");
const { createUsCompanyDirectoryClassificationService } = require("./directory-classification-service.js");
const { projectUsCompanyInvestmentField } = require("./investment-field-service.js");

function createUsCompanyUpdateService({
  store = null,
  detailService = null,
  classifyCompanyDirectory = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const fundingService = createUsCompanyFundingService();
  const classificationService = createUsCompanyDirectoryClassificationService({ classifyCompanyDirectory, now });

  async function update(payload = {}) {
    if (!store?.readUsCompanyById || !store?.upsertUsCompanyRecord) return Result.fail("US company store required");
    const companyId = String(payload.companyId || payload.entryId || "").trim();
    if (!companyId) return Result.fail("US company id required");
    const current = await store.readUsCompanyById(companyId);
    if (!current) return Result.fail("US company not found");
    const patch = normalizeUsCompanyPatch(payload.patch || {});
    const updatedAt = now();
    let next = fundingService.apply(buildUpdatedCompany(current, patch, updatedAt));
    if (getCompanyDirectoryClassificationSignature(next) !== getCompanyDirectoryClassificationSignature(current)) {
      next.directoryCategoryClassification = await classificationService.classify(next, {
        actor: payload.actor || "当前用户",
        classifiedAt: updatedAt,
        evidenceSourceIds: next.sourceIds || []
      });
    }
    next = projectUsCompanyInvestmentField(next);
    next.versions = Array.isArray(next.versions) ? next.versions : [];
    next.versions.unshift({ at: updatedAt, by: payload.actor || "当前用户", reason: payload.reason || "人工编辑 US 公司" });
    const currentDetail = await detailService?.readDetail?.(companyId);
    const currentSnapshot = currentDetail?.entry ? buildUsCompanyVersionSnapshot(currentDetail.entry) : buildUsCompanyVersionSnapshot(current);
    const updateResult = await store.upsertUsCompanyRecord(next, { companyId, updatedAt, status: next.status });
    if (updateResult?.ok === false) return updateResult;
    await persistFundingAndVersion(store, companyId, next, currentSnapshot, payload);
    await appendAuditEvent("us_company.update", {
      actor: payload.actor || "当前用户",
      companyId,
      title: next.title,
      reason: payload.reason || "人工编辑 US 公司"
    });
    const detail = await detailService?.readDetail?.(companyId);
    return {
      ok: true,
      companyId,
      updatedAt,
      sourceRevision: next.fundingProjection?.sourceRevision || "",
      detail
    };
  }

  return { update };
}

function buildUpdatedCompany(current = {}, patch = {}, updatedAt = "") {
  const fundingFactsReset = Object.prototype.hasOwnProperty.call(patch, "fundingEvents") ? {
    fundingClaims: [],
    canonicalFundingEvents: [],
    fundingProjection: null,
    fundingFactsVersion: 0
  } : {};
  return {
    ...current,
    ...patch,
    ...fundingFactsReset,
    id: current.id,
    type: "US公司",
    status: current.status || "已发布",
    title: patch.title || current.title || "",
    companyName: patch.title || current.companyName || current.title || "",
    nameEn: patch.title || current.nameEn || current.title || "",
    updatedAt
  };
}

async function persistFundingAndVersion(store, companyId, company, currentSnapshot, payload) {
  if (typeof store.replaceUsCompanyFundingBundle === "function") {
    await store.replaceUsCompanyFundingBundle(companyId, {
      claims: company.fundingClaims || [],
      canonicalEvents: company.canonicalFundingEvents || [],
      projection: company.fundingProjection || null
    });
  }
  if (typeof store.recordUsCompanyVersion === "function") {
    await store.recordUsCompanyVersion({
      company: currentSnapshot,
      actor: payload.actor || "当前用户",
      reason: payload.reason || "人工编辑 US 公司",
      source: "manual_edit"
    });
  }
}

function normalizeUsCompanyPatch(patch = {}) {
  const safe = patch && typeof patch === "object" ? patch : {};
  const editableKeys = ["title", "summary", "companyIntro", "companyIntroData", "sections", "companyAliases", "tags", "ceo", "founders", "founderProfiles", "fundingEvents"];
  const next = {};
  for (const key of editableKeys) {
    if (Object.prototype.hasOwnProperty.call(safe, key)) next[key] = safe[key];
  }
  if (next.sections && typeof next.sections === "object") {
    next.sections = { ...next.sections };
    delete next.sections["本轮融资"];
    delete next.sections["融资历史"];
  }
  return next;
}

module.exports = {
  buildUpdatedCompany,
  createUsCompanyUpdateService,
  normalizeUsCompanyPatch
};
