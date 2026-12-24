"use strict";

const { Result } = require("../shared/result.js");

function createEntityIdentityBackfillService({
  readEntriesByType,
  readUsCompanies,
  projectEntryIdentity,
  projectUsCompanyIdentity,
  projectUsCompanyFundingRelationships
} = {}) {
  if (typeof readEntriesByType !== "function") throw new Error("readEntriesByType is required");
  if (typeof readUsCompanies !== "function") throw new Error("readUsCompanies is required");
  if (typeof projectEntryIdentity !== "function") throw new Error("projectEntryIdentity is required");
  if (typeof projectUsCompanyIdentity !== "function") throw new Error("projectUsCompanyIdentity is required");
  if (typeof projectUsCompanyFundingRelationships !== "function") {
    throw new Error("projectUsCompanyFundingRelationships is required");
  }

  async function run({ execute = false, ids = [], limit = 100 } = {}) {
    const selectedIds = new Set((ids || []).map((id) => String(id || "").trim()).filter(Boolean));
    const safeLimit = Math.max(1, Math.min(1000, Number(limit) || 100));
    const [companies, people, overseas] = await Promise.all([
      readEntriesByType("公司"),
      readEntriesByType("人物"),
      readUsCompanies()
    ]);
    const targets = [
      ...selectPublished(companies).map((record) => ({ library: "entry", record })),
      ...selectPublished(people).map((record) => ({ library: "entry", record })),
      ...selectPublished(overseas).map((record) => ({ library: "overseas", record }))
    ]
      .filter(({ record }) => !selectedIds.size || selectedIds.has(String(record.id || "")))
      .sort(compareTargets)
      .slice(0, safeLimit);
    if (!execute) {
      return Result.ok({
        execute: false,
        selected: targets.length,
        targets: targets.map(summarizeTarget),
        projected: 0,
        failed: 0
      });
    }
    const results = [];
    for (const target of targets) {
      try {
        const result = target.library === "entry"
          ? await projectEntryIdentity(target.record)
          : await projectOverseasTarget(target.record);
        results.push({
          ...summarizeTarget(target),
          ok: result?.ok !== false,
          error: result?.error || "",
          relationshipProjection: result?.relationshipProjection || null
        });
      } catch (error) {
        results.push({ ...summarizeTarget(target), ok: false, error: error.message || String(error) });
      }
    }
    return Result.ok({
      execute: true,
      selected: targets.length,
      projected: results.filter((item) => item.ok).length,
      failed: results.filter((item) => !item.ok).length,
      results
    });
  }

  async function projectOverseasTarget(company) {
    const identityResult = await projectUsCompanyIdentity({ companyId: company.id, company });
    if (identityResult?.ok === false) return identityResult;
    const relationshipProjection = await projectUsCompanyFundingRelationships({ companyId: company.id });
    if (relationshipProjection?.ok === false) {
      return { ...relationshipProjection, identityProjected: true, relationshipProjection };
    }
    return { ok: true, identityProjected: true, relationshipProjection };
  }

  return Object.freeze({ run });
}

function selectPublished(records = []) {
  return (Array.isArray(records) ? records : []).filter((record) => (
    record?.id && ["已发布", "published"].includes(String(record.status || "").trim())
  ));
}

function compareTargets(left, right) {
  return `${left.library}:${left.record.id}`.localeCompare(`${right.library}:${right.record.id}`);
}

function summarizeTarget({ library, record }) {
  return {
    library,
    id: String(record.id || ""),
    type: String(record.type || (library === "overseas" ? "US公司" : "")),
    title: String(record.title || record.nameEn || record.companyName || "")
  };
}

module.exports = {
  createEntityIdentityBackfillService,
  selectPublished
};
