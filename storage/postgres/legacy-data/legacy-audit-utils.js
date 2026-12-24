"use strict";

function industryReportFromRow(row = {}) {
  return {
    id: row.id || "",
    entryId: row.entry_id || "",
    title: row.title || "",
    researchTemplate: row.research_template || "",
    status: row.status || "",
    reportRef: row.report_ref || "",
    reportPreview: row.report_preview || "",
    reportBytes: Number(row.report_bytes || 0),
    data: row.data || {},
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

function normalizeStringArray(value) {
  const items = Array.isArray(value) ? value : (value ? [value] : []);
  return Array.from(new Set(items.map((item) => String(item || "").trim()).filter(Boolean)));
}

async function normalizeSourcePatchForWrite(runner, sourceId, patch = {}) {
  if (!sourceId || !Array.isArray(patch.usedBy)) return patch;
  const result = await runner.query("SELECT data FROM wiki_sources_core WHERE id = $1 LIMIT 1", [sourceId]);
  const current = result?.rows?.[0]?.data || {};
  return {
    ...patch,
    usedBy: mergeSourceUsedByIds(current.usedBy, patch.usedBy)
  };
}

function mergeSourceUsedByIds(currentValue = [], patchValue = []) {
  return Array.from(new Set([
    ...normalizeSourceUsedByIds(currentValue),
    ...normalizeSourceUsedByIds(patchValue)
  ]));
}

function normalizeSourceUsedByIds(value = []) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(item));
}

function removeUndefinedValues(value = {}) {
  return Object.fromEntries(Object.entries(value || {}).filter(([, item]) => item !== undefined));
}

module.exports = {
  industryReportFromRow,
  normalizeSourcePatchForWrite,
  normalizeStringArray,
  removeUndefinedValues
};
