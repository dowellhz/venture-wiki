"use strict";

const { Result } = require("../shared/result.js");
const { buildDeterministicSections } = require("./meeting-sum-report-builder-service.js");

function createMeetingSumRemediationService() {
  async function repair({ report = {}, findings = [] } = {}) {
    const repairableCodes = new Set([
      "report_item_without_claim",
      "analysis_projected_as_fact",
      "conflicted_claim_projected_as_fact",
      "report_empty"
    ]);
    if (!findings.some((finding) => repairableCodes.has(finding.code))) {
      return Result.ok({ report, changed: false });
    }
    const sections = buildDeterministicSections(report.claims, report.conflicts);
    return Result.ok({
      report: { ...report, sections },
      changed: JSON.stringify(sections) !== JSON.stringify(report.sections)
    });
  }

  return { repair };
}

module.exports = { createMeetingSumRemediationService };
