"use strict";

function selectCompanyProfileRecords(records = [], {
  ids = [],
  limit = 0
} = {}) {
  const selectedIds = new Set((Array.isArray(ids) ? ids : [])
    .map((id) => cleanText(id))
    .filter(Boolean));
  const sorted = [...(Array.isArray(records) ? records : [])]
    .filter((record) => !selectedIds.size || selectedIds.has(cleanText(record?.id)))
    .sort((left, right) => (
      timestamp(right.updatedAt || right.updated_at) - timestamp(left.updatedAt || left.updated_at)
        || recordKey(left).localeCompare(recordKey(right))
    ));
  return Number(limit) > 0 ? sorted.slice(0, Number(limit)) : sorted;
}

function recordKey(record = {}) {
  return cleanText(
    record.id
      || record.title
      || record.nameEn
      || record.companyName
  );
}

function timestamp(value = "") {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function cleanText(value) {
  return String(value || "").trim();
}

module.exports = {
  selectCompanyProfileRecords
};
