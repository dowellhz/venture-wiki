"use strict";

const { Result } = require("../shared/result.js");
const {
  applyCompanyProfileQualityIsolation,
  buildCompanyProfileIsolation
} = require("../shared-company/company-profile-isolation-service.js");

function createCompanyProfileIsolationCommandService({
  readEntry,
  updateCompanyProfileIsolation = null,
  now = () => new Date().toISOString()
} = {}) {
  if (typeof readEntry !== "function") throw new TypeError("readEntry is required");
  if (typeof updateCompanyProfileIsolation !== "function") throw new TypeError("updateCompanyProfileIsolation is required");

  async function isolateEntry({
    entryId,
    code,
    reason,
    actor = "公司画像实体隔离",
    severity = "high",
    evidenceRefs = []
  } = {}) {
    const entry = await readEntry(entryId);
    if (!entry) return Result.fail("Entry not found", { entryId });
    if (entry.type !== "公司") return Result.fail("Only company entries can be isolated", { entryId });
    const isolation = buildCompanyProfileIsolation({
      code,
      reason,
      actor,
      severity,
      evidenceRefs,
      isolatedAt: now(),
      retryable: true
    });
    if (!isolation) return Result.fail("Isolation code and reason are required", { entryId });

    const currentIsolation = entry.companyProfileQuality?.isolation;
    if (
      currentIsolation?.status === "active"
      && currentIsolation.code === isolation.code
      && currentIsolation.reason === isolation.reason
    ) {
      return Result.ok({ entryId, status: "unchanged", isolation: currentIsolation });
    }

    const companyProfileQuality = applyCompanyProfileQualityIsolation(
      entry.companyProfileQuality || {},
      {
        ...(entry.companyProfileQuality || {}),
        isolation
      }
    );
    const next = {
      ...entry,
      companyProfileQuality,
      updatedAt: now()
    };
    const written = await updateCompanyProfileIsolation(entry.id, {
      companyProfileQuality,
      updatedAt: next.updatedAt
    }, {
      expectedRevision: entry.entryRevision,
      actor,
      reason: `高风险实体隔离：${isolation.code}`,
      source: "company_profile_isolation"
    });
    if (written?.ok === false) {
      return Result.fail(written.error || "Company isolation write failed", { entryId });
    }
    return Result.ok({
      entryId,
      status: "isolated",
      isolation,
      versionId: written.versionId || ""
    });
  }

  return { isolateEntry };
}

module.exports = {
  createCompanyProfileIsolationCommandService
};
