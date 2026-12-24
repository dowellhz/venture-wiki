"use strict";

const { Result } = require("../shared/result.js");

function createMeetingSumQualityRepairRunner({
  qualityGate,
  remediationService = null,
  maxAttempts = 2
} = {}) {
  if (typeof qualityGate?.inspect !== "function") {
    throw new Error("meeting-sum qualityGate.inspect is required");
  }

  async function run(context = {}, initialReport = {}) {
    let report = initialReport;
    let quality = qualityGate.inspect(report);
    let best = { report, quality };
    const attempts = [];
    for (let attempt = 1; !quality.passed && attempt <= maxAttempts; attempt += 1) {
      if (typeof remediationService?.repair !== "function") break;
      const repaired = await remediationService.repair({
        context,
        report,
        findings: quality.blockingFindings,
        attempt
      });
      if (!repaired?.ok) {
        attempts.push({ attempt, ok: false, error: repaired?.error || "quality repair failed" });
        continue;
      }
      const candidate = repaired.report;
      if (!candidate || reportFingerprint(candidate) === reportFingerprint(report)) {
        attempts.push({ attempt, ok: true, changed: false });
        break;
      }
      report = candidate;
      quality = qualityGate.inspect(report);
      attempts.push({ attempt, ok: true, changed: true, score: quality.score });
      if (quality.score > best.quality.score) best = { report, quality };
    }
    if (quality.score < best.quality.score) ({ report, quality } = best);
    return Result.ok({ report, quality, attempts, exhausted: !quality.passed });
  }

  return { run };
}

function reportFingerprint(report = {}) {
  return JSON.stringify({
    identity: report.identity,
    sections: report.sections,
    claims: report.claims,
    conflicts: report.conflicts
  });
}

module.exports = {
  createMeetingSumQualityRepairRunner,
  reportFingerprint
};
