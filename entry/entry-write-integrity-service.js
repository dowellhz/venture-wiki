"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  createEntryCitationWriteGateService
} = require("./entry-citation-write-gate-service.js");
const {
  autoRepairEntryRegression,
  evaluateEntryRegression
} = require("./entry-regression-signal-service.js");

function createEntryWriteIntegrityService({
  citationEvidenceService,
  appendAuditEvent,
  now = () => new Date().toISOString()
} = {}) {
  const auditRecorder = createAuditRecorder(appendAuditEvent);
  const citationWriteGate = createEntryCitationWriteGateService({ citationEvidenceService });

  async function evaluateEntryWriteIntegrity({
    previous = null,
    entry = {},
    sources = [],
    draftId = "",
    actor = "system",
    audit = true
  } = {}) {
    const citation = await citationWriteGate.evaluateCitationWrite({ previous, next: entry, sources });
    if (!citation.ok) {
      const report = buildIntegrityReport({ citation, regression: evaluateEntryRegression({ previous, next: entry }) });
      await auditReport("entry.write_integrity.blocked", report, { draftId, entry, actor, audit });
      return Result.fail(citation.error, { ...report, contentRetained: true });
    }

    const initialRegression = evaluateEntryRegression({ previous, next: entry });
    const repair = autoRepairEntryRegression({ previous, next: entry, report: initialRegression });
    const report = buildIntegrityReport({
      citation,
      regression: repair.report,
      repairedFields: repair.repairedFields
    });
    if (repair.report.blocking) {
      await auditReport("entry.write_integrity.blocked", report, { draftId, entry, actor, audit });
      return Result.fail("条目更新存在无法自动修复的内容退化", { ...report, contentRetained: true });
    }

    const eventType = report.repaired ? "entry.write_integrity.repaired" : "entry.write_integrity.passed";
    await auditReport(eventType, report, { draftId, entry, actor, audit });
    return Result.ok(report);
  }

  async function auditReport(type, report, { draftId, entry, actor, audit }) {
    if (!audit || typeof appendAuditEvent !== "function") return;
    await auditRecorder.record(type, {
      actor,
      draftId,
      entryId: entry.id || "",
      title: entry.title || "",
      checkedAt: now(),
      report
    });
  }

  return { evaluateEntryWriteIntegrity };
}

function buildIntegrityReport({ citation, regression, repairedFields = [] }) {
  const citationRepairs = Array.isArray(citation.repairs) ? citation.repairs : [];
  return {
    blocking: Boolean(!citation.ok || regression.blocking),
    severity: !citation.ok || regression.blocking ? "high" : "none",
    repaired: Boolean(citation.repaired || repairedFields.length),
    repairs: [
      ...citationRepairs,
      ...repairedFields.map((field) => ({ kind: "restore_regressed_field", field }))
    ],
    warnings: Array.isArray(citation.warnings) ? citation.warnings : [],
    citation: {
      ok: citation.ok,
      changedCitationIds: citation.changedCitationIds || [],
      invalidCitationIds: citation.invalidCitationIds || [],
      verification: citation.verification || []
    },
    regression
  };
}

module.exports = {
  createEntryWriteIntegrityService
};
