"use strict";

const {
  ROUND_PATTERN,
  normalizeWhitespace
} = require("./company-evidence-field-collector.js");

const MATERIAL_FIELD_PATTERN = /融资|投资方|轮次|估值|金额|财务|收入|营收|利润|ARR|GMV|客户数|成立|总部|CEO|创始/;

function detectFieldConflicts(field = {}, evidence = []) {
  const conflictEvidence = evidence.filter((item) => item.sourceTrust !== "current_snapshot");
  if (conflictEvidence.length < 2 || !MATERIAL_FIELD_PATTERN.test(field.label)) return [];
  if (/融资|轮次/.test(field.label)) {
    return detectFinancingFieldConflicts(field, conflictEvidence);
  }
  const numberValues = collectDistinctMatches(conflictEvidence, /(?:\d{4}年|\d+(?:\.\d+)?\s*(?:亿元|万元|万美元|亿美元|人民币|美元|%))/gi);
  const conflicts = [];
  if (/融资|估值|金额|财务|收入|营收|利润|ARR|GMV|客户数/.test(field.label) && numberValues.length > 1) {
    conflicts.push(buildConflict("number", numberValues, conflictEvidence));
  }
  return conflicts.slice(0, 3);
}

function detectFinancingFieldConflicts(field, evidence) {
  const expectedText = String(field.value || "");
  const conflicts = [];
  const roundConflict = findUnsupportedEvidenceValues(
    evidence,
    ROUND_PATTERN,
    expectedText.match(ROUND_PATTERN) || []
  );
  if (roundConflict) conflicts.push(buildConflict("round", roundConflict.values, roundConflict.evidence));
  const numberPattern = /(?:\d{4}年|\d+(?:\.\d+)?\s*(?:亿元|万元|万美元|亿美元|人民币|美元|%))/gi;
  const numberConflict = findUnsupportedEvidenceValues(
    evidence,
    numberPattern,
    expectedText.match(numberPattern) || []
  );
  if (numberConflict) conflicts.push(buildConflict("number", numberConflict.values, numberConflict.evidence));
  return conflicts.slice(0, 3);
}

function findUnsupportedEvidenceValues(evidence, pattern, expectedValues) {
  const expected = new Set(expectedValues.map(normalizeConflictValue).filter(Boolean));
  if (!expected.size) return null;
  const supporting = [];
  const unsupported = [];
  for (const item of evidence) {
    const values = (String(item.quote || "").match(pattern) || [])
      .map(normalizeConflictValue)
      .filter(Boolean);
    if (!values.length) continue;
    if (values.some((value) => expected.has(value))) {
      supporting.push(item);
      continue;
    }
    const unexpectedValues = values.filter((value) => !expected.has(value));
    if (unexpectedValues.length) unsupported.push({ item, values: unexpectedValues });
  }
  if (!supporting.length || !unsupported.length) return null;
  return {
    values: Array.from(new Set(unsupported.flatMap((row) => row.values))),
    evidence: [...supporting, ...unsupported.map((row) => row.item)]
  };
}

function normalizeConflictValue(value) {
  return normalizeWhitespace(value).toLowerCase();
}

function collectDistinctMatches(evidence = [], pattern) {
  const values = [];
  for (const item of evidence) {
    const matches = String(item.quote || "").match(pattern) || [];
    for (const match of matches) {
      const value = normalizeWhitespace(match);
      if (value && !values.includes(value)) values.push(value);
    }
  }
  return values;
}

function buildConflict(kind, values, evidence = []) {
  return {
    kind,
    values: values.slice(0, 4),
    sourceIds: Array.from(new Set(evidence.map((item) => item.sourceId).filter(Boolean))).slice(0, 4)
  };
}

module.exports = {
  collectDistinctMatches,
  detectFieldConflicts,
  findUnsupportedEvidenceValues
};
