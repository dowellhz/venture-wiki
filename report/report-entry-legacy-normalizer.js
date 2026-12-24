"use strict";

const {
  LEGACY_ISSUE_SEVERITIES,
  normalizeStringArray
} = require("../entry/entry-legacy-normalizer.js");

const LEGACY_REPORT_REPAIR_CODES = Object.freeze({
  ENTRY_FIELDS_MISSING: "report.ref.entry_fields_missing",
  REF_BROKEN: "report.ref.broken",
  SOURCE_IDS_AVAILABLE: "report.data.source_ids_available"
});

function normalizeLegacyReportEntry(entry, report = null, context = {}) {
  if (!entry || typeof entry !== "object" || !report) {
    return { value: entry, repairs: [], issues: [] };
  }
  const value = { ...entry };
  const repairs = [];
  const issues = [];
  const reportRef = String(report.reportRef || "").trim();
  const reportPreview = String(report.reportPreview || "");
  const reportBytes = Number(report.reportBytes || 0);

  copyReportField(value, repairs, "companyIntroRef", reportRef, "wiki_industry_reports.report_ref");
  copyReportField(value, repairs, "companyIntroBytes", reportBytes, "wiki_industry_reports.report_bytes");
  copyReportField(value, repairs, "companyIntroPreview", reportPreview, "wiki_industry_reports.report_preview");

  const body = String(context.reportBody || "");
  if (body.trim()) {
    value.companyIntro = body;
  }

  if (context.reportRefBroken) {
    if (!body.trim() && value.companyIntro === reportPreview) value.companyIntro = "";
    issues.push({
      code: LEGACY_REPORT_REPAIR_CODES.REF_BROKEN,
      severity: LEGACY_ISSUE_SEVERITIES.BLOCKING,
      path: "reportRef",
      message: context.reportRefError || "Legacy report content reference is broken.",
      source: "wiki_industry_reports.report_ref"
    });
  }

  const entrySourceIds = normalizeStringArray(value.sourceIds);
  const reportSourceIds = normalizeStringArray(report.data?.sourceIds);
  if (!entrySourceIds.length && reportSourceIds.length) {
    repairs.push({
      code: LEGACY_REPORT_REPAIR_CODES.SOURCE_IDS_AVAILABLE,
      severity: LEGACY_ISSUE_SEVERITIES.REPAIRABLE,
      path: "sourceIds",
      before: Array.isArray(value.sourceIds) ? value.sourceIds : (value.sourceIds || []),
      after: reportSourceIds,
      source: "wiki_industry_reports.data.sourceIds",
      message: "Legacy report data contains sourceIds missing from entry."
    });
    value.sourceIds = reportSourceIds;
  } else {
    value.sourceIds = entrySourceIds;
  }

  if (!value.renderMode && report.data?.renderMode) value.renderMode = report.data.renderMode;
  if (!value.sections && report.data?.sections) value.sections = report.data.sections;
  if (!value.researchPlan && report.data?.researchPlan) value.researchPlan = report.data.researchPlan;
  if (!value.researchTemplate && report.researchTemplate) value.researchTemplate = report.researchTemplate;
  if (!value.industryReportId && report.id) value.industryReportId = report.id;

  return { value, repairs, issues };
}

function copyReportField(value, repairs, path, after, source) {
  if (after === "" || after === 0 || after === null || after === undefined) return;
  const before = value[path];
  const hasValue = typeof before === "number" ? before > 0 : String(before || "").trim();
  if (hasValue) return;
  value[path] = after;
  repairs.push({
    code: LEGACY_REPORT_REPAIR_CODES.ENTRY_FIELDS_MISSING,
    severity: LEGACY_ISSUE_SEVERITIES.REPAIRABLE,
    path,
    before: before || "",
    after,
    source,
    message: `Legacy report entry is missing ${path}.`
  });
}

module.exports = {
  LEGACY_REPORT_REPAIR_CODES,
  normalizeLegacyReportEntry
};
