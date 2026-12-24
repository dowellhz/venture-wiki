"use strict";

const REQUIRED_LIBRARIES = Object.freeze(["company", "overseas"]);

function evaluateCompanyProfileWriteReadiness(reports = {}, {
  library = "all",
  limit = 0
} = {}) {
  const blockingIssues = [];
  const observations = [];
  if (library !== "all" || limit > 0) {
    blockingIssues.push(issue(
      "incomplete_audit_scope",
      "",
      "Write 模式切换前必须执行中文和海外全库审计。",
      { library, limit }
    ));
  }

  for (const requiredLibrary of REQUIRED_LIBRARIES) {
    evaluateLibraryReport(
      requiredLibrary,
      reports?.[requiredLibrary],
      blockingIssues,
      observations
    );
  }

  return {
    schemaVersion: 1,
    ready: blockingIssues.length === 0,
    scope: {
      library,
      limit,
      full: library === "all" && limit === 0
    },
    blockingIssueCount: blockingIssues.length,
    blockingIssues,
    observations
  };
}

function evaluateLibraryReport(library, report, blockingIssues, observations) {
  if (!report || typeof report !== "object") {
    blockingIssues.push(issue(
      "missing_library_report",
      library,
      "缺少必需的公司库审计报告。"
    ));
    return;
  }
  if (Number(report.total || 0) <= 0) {
    blockingIssues.push(issue(
      "empty_library_report",
      library,
      "公司库审计范围为空，无法确认写入安全性。"
    ));
    return;
  }

  const writeEligibility = report.writeEligibility || report;
  requireCompleteRatio(
    writeEligibility.profileV2Coverage,
    "profile_v2_coverage_incomplete",
    library,
    "仍有记录缺少 CompanyProfileV2。",
    blockingIssues
  );
  requireCompleteRatio(
    writeEligibility.coreSectionKeyCoverage,
    "core_section_keys_incomplete",
    library,
    "该公司库要求的核心栏目键尚未完整覆盖。",
    blockingIssues
  );

  const shadowChangedCount = Number(writeEligibility.shadowChangedCount || 0);
  if (shadowChangedCount > 0) {
    blockingIssues.push(issue(
      "shadow_projection_not_converged",
      library,
      "Shadow 投影仍会修改现有记录。",
      { count: shadowChangedCount }
    ));
  }
  const fundingProjectionDriftCount = Number(writeEligibility.fundingProjectionDriftCount || 0);
  if (fundingProjectionDriftCount > 0) {
    blockingIssues.push(issue(
      "funding_projection_drift",
      library,
      "融资事实与展示投影仍存在 revision 漂移。",
      { count: fundingProjectionDriftCount }
    ));
  }

  addCoverageObservation(
    observations,
    library,
    "core_section_content_incomplete",
    report.coreSectionContentCoverage
  );
  addCoverageObservation(
    observations,
    library,
    "field_evidence_incomplete",
    report.fieldEvidenceCoverage
  );
  addCoverageObservation(
    observations,
    library,
    "identity_domain_incomplete",
    report.identityDomainCoverage
  );
  const warningCount = Number(report.unresolvedWarningCount || 0);
  if (warningCount > 0) {
    observations.push({
      code: "unresolved_quality_warnings",
      library,
      blocking: false,
      count: warningCount
    });
  }
  const isolatedRecordCount = Number(report.isolatedRecordCount || 0);
  if (isolatedRecordCount > 0) {
    observations.push({
      code: "isolated_high_risk_records",
      library,
      blocking: false,
      count: isolatedRecordCount
    });
  }
}

function requireCompleteRatio(summary, code, library, message, blockingIssues) {
  const count = Number(summary?.count || 0);
  const total = Number(summary?.total || 0);
  if (total > 0 && count === total) return;
  blockingIssues.push(issue(code, library, message, { count, total }));
}

function addCoverageObservation(observations, library, code, summary) {
  const count = Number(summary?.count || 0);
  const total = Number(summary?.total || 0);
  if (total <= 0 || count === total) return;
  observations.push({
    code,
    library,
    blocking: false,
    count,
    total,
    ratio: Number(summary?.ratio || 0)
  });
}

function issue(code, library, message, detail = {}) {
  return {
    code,
    library,
    blocking: true,
    message,
    ...detail
  };
}

module.exports = {
  REQUIRED_LIBRARIES,
  evaluateCompanyProfileWriteReadiness
};
