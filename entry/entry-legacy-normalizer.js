"use strict";

const LEGACY_ENTRY_REPAIR_CODES = Object.freeze({
  REPORT_RENDER_MODE_MISSING: "entry.report.render_mode_missing",
  REPORT_ID_MISSING: "entry.report.id_missing",
  SOURCE_IDS_INVALID: "entry.content.source_ids_invalid",
  PREVIEW_MISSING: "entry.content.preview_missing"
});

const LEGACY_ISSUE_SEVERITIES = Object.freeze({
  INFO: "info",
  REPAIRABLE: "repairable",
  BLOCKING: "blocking"
});

function normalizeLegacyEntry(entry, context = {}) {
  if (!entry || typeof entry !== "object") {
    return { value: entry, repairs: [], issues: [] };
  }
  const value = { ...entry };
  const repairs = [];
  const issues = [];
  const report = context.industryReport || context.report || null;

  if (isLegacyMarkdownReportEntry(value, report)) {
    if (!String(value.renderMode || "").trim()) {
      addRepair(repairs, {
        code: LEGACY_ENTRY_REPAIR_CODES.REPORT_RENDER_MODE_MISSING,
        path: "renderMode",
        before: value.renderMode || "",
        after: "markdown",
        source: report ? "wiki_industry_reports.entry_id" : "entry.report_heuristic",
        message: "Legacy report entry is missing renderMode."
      });
      value.renderMode = "markdown";
    }

    const reportId = String(report?.id || value.industryReportId || `industry_report_${value.id || ""}`).trim();
    if (reportId && !String(value.industryReportId || "").trim()) {
      addRepair(repairs, {
        code: LEGACY_ENTRY_REPAIR_CODES.REPORT_ID_MISSING,
        path: "industryReportId",
        before: value.industryReportId || "",
        after: reportId,
        source: report ? "wiki_industry_reports.id" : "entry.id",
        message: "Legacy report entry is missing industryReportId."
      });
      value.industryReportId = reportId;
    }
  }

  if (!Array.isArray(value.sourceIds)) {
    const reportSourceIds = normalizeStringArray(report?.data?.sourceIds);
    const normalizedSourceIds = reportSourceIds.length ? reportSourceIds : normalizeStringArray(value.sourceIds);
    addRepair(repairs, {
      code: LEGACY_ENTRY_REPAIR_CODES.SOURCE_IDS_INVALID,
      path: "sourceIds",
      before: value.sourceIds,
      after: normalizedSourceIds,
      source: reportSourceIds.length ? "wiki_industry_reports.data.sourceIds" : "entry.sourceIds",
      message: "Legacy entry sourceIds is not an array."
    });
    value.sourceIds = normalizedSourceIds;
  }

  if (shouldRecordMissingPreview(value)) {
    const preview = String(value.companyIntro || "").slice(0, 500);
    addRepair(repairs, {
      code: LEGACY_ENTRY_REPAIR_CODES.PREVIEW_MISSING,
      path: "companyIntroPreview",
      before: value.companyIntroPreview || "",
      after: preview,
      source: "entry.companyIntro",
      message: "Legacy entry has content but no preview."
    });
    value.companyIntroPreview = preview;
  }

  return { value, repairs, issues };
}

function isLegacyMarkdownReportEntry(entry = {}, report = null) {
  if (!["行业", "速递"].includes(entry?.type)) return false;
  const renderMode = String(entry.renderMode || "").trim();
  if (renderMode === "markdown") return true;
  if (renderMode) return false;
  return Boolean(report || entry.companyIntroRef || entry.companyIntro || entry.industryReportId);
}

function shouldRecordMissingPreview(entry = {}) {
  if (String(entry.companyIntroPreview || "").trim()) return false;
  return Boolean(String(entry.companyIntro || "").trim() || String(entry.companyIntroRef || "").trim());
}

function normalizeStringArray(value) {
  const items = Array.isArray(value) ? value : (value ? [value] : []);
  return Array.from(new Set(items.map((item) => String(item || "").trim()).filter(Boolean)));
}

function addRepair(repairs, repair = {}) {
  repairs.push({
    code: repair.code || "",
    severity: LEGACY_ISSUE_SEVERITIES.REPAIRABLE,
    path: repair.path || "",
    before: repair.before,
    after: repair.after,
    source: repair.source || "",
    message: repair.message || ""
  });
}

module.exports = {
  LEGACY_ENTRY_REPAIR_CODES,
  LEGACY_ISSUE_SEVERITIES,
  normalizeLegacyEntry,
  isLegacyMarkdownReportEntry,
  normalizeStringArray
};
