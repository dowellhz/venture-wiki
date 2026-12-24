"use strict";

const { Result } = require("../shared/result.js");

function createEntryCitationWriteGateService({ citationEvidenceService } = {}) {
  if (!citationEvidenceService?.verifyEntryCitations || !citationEvidenceService?.buildEntryCitations) {
    return {
      evaluateCitationWrite: async () => Result.fail("Citation evidence service is unavailable", {
        blocking: true,
        severity: "high",
        reason: "citation_service_unavailable"
      })
    };
  }

  async function evaluateCitationWrite({ previous = null, next = {}, sources = [] } = {}) {
    const changedCitationIds = findChangedCitationIds(previous?.citations, next.citations);
    const verification = citationEvidenceService.verifyEntryCitations(next, sources);
    const changedSet = new Set(changedCitationIds);
    const invalidChanged = verification.filter((item) => changedSet.has(item.id) && !item.ok);
    const legacyWarnings = verification.filter((item) => !changedSet.has(item.id) && !item.ok);

    if (!invalidChanged.length) {
      return Result.ok({
        blocking: false,
        changedCitationIds,
        repaired: false,
        repairs: [],
        verification,
        warnings: buildLegacyWarnings(legacyWarnings)
      });
    }

    const beforeCount = citationCount(next.citations);
    const rebuilt = citationEvidenceService.buildEntryCitations(next, sources);
    const rebuiltVerification = citationEvidenceService.verifyEntryCitations({ ...next, citations: rebuilt }, sources);
    const rebuiltInvalid = rebuiltVerification.filter((item) => !item.ok);
    if (!citationCount(rebuilt) || rebuiltInvalid.length) {
      return Result.fail("新增或修改的引用无法由当前来源验证", {
        blocking: true,
        severity: "high",
        reason: "changed_citation_unverifiable",
        changedCitationIds,
        invalidCitationIds: invalidChanged.map((item) => item.id),
        verification,
        rebuiltVerification,
        warnings: buildLegacyWarnings(legacyWarnings),
        contentRetained: true
      });
    }

    next.citations = rebuilt;
    return Result.ok({
      blocking: false,
      changedCitationIds,
      repaired: true,
      repairs: [{ kind: "rebuild_citations", beforeCount, afterCount: citationCount(rebuilt) }],
      verification: rebuiltVerification,
      warnings: []
    });
  }

  return { evaluateCitationWrite };
}

function findChangedCitationIds(previous = {}, next = {}) {
  const before = isPlainObject(previous) ? previous : {};
  const after = isPlainObject(next) ? next : {};
  return Object.keys(after).filter((id) => stableStringify(before[id]) !== stableStringify(after[id]));
}

function buildLegacyWarnings(items) {
  if (!items.length) return [];
  return [{
    kind: "legacy_citation_unverifiable",
    severity: "warning",
    blocking: false,
    citationIds: items.map((item) => item.id)
  }];
}

function citationCount(value) {
  return isPlainObject(value) ? Object.keys(value).length : 0;
}

function stableStringify(value) {
  return JSON.stringify(sortJson(value));
}

function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson);
  if (!value || typeof value !== "object") return value;
  return Object.keys(value).sort().reduce((result, key) => {
    result[key] = sortJson(value[key]);
    return result;
  }, {});
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

module.exports = {
  createEntryCitationWriteGateService,
  findChangedCitationIds
};
