"use strict";

const { findEvidenceForClaim } = require("../quality/citation-evidence-service.js");
const {
  PENDING_PATTERN,
  buildFieldClaims,
  collectCompanyFields,
  dedupeBy,
  isGarbledQuote,
  normalizeForMatch,
  previewText
} = require("./evidence/company-evidence-field-collector.js");
const {
  normalizeSourceTexts
} = require("./evidence/company-evidence-source-normalizer.js");
const {
  PRIMARY_SOURCE_TRUSTS,
  classifyCompanyEvidenceSource,
  hasOnlyCurrentSnapshotEvidence,
  hasPrimaryCompanyEvidence,
  isStrongCompanyEvidenceTrust
} = require("./evidence/company-evidence-source-trust.js");
const {
  detectFieldConflicts
} = require("./evidence/company-evidence-conflict-detector.js");
const {
  findCompanyNameEvidence
} = require("./evidence/company-name-evidence-matcher.js");
const {
  dedupeIndependentEvidence
} = require("./evidence/company-evidence-independence.js");

function createCompanyEvidenceService({
  quoteMinLength = 16,
  quoteMaxLength = 240,
  maxFields = 24,
  maxSourcesPerField = 4
} = {}) {
  function buildFieldEvidence(entry = {}, sources = []) {
    if (entry?.type !== "公司") return [];
    const sourceTexts = normalizeSourceTexts(sources);
    const fields = collectCompanyFields(entry).slice(0, maxFields);
    return fields.map((field) => evaluateField(field, sourceTexts));
  }

  function evaluateField(field, sourceTexts) {
    const evidence = rankEvidenceByTrust(
      findFieldEvidence(field, sourceTexts)
    ).slice(0, maxSourcesPerField);
    const conflicts = detectFieldConflicts(field, evidence);
    const status = classifyEvidenceStatus(field, evidence, conflicts);
    return {
      fieldKey: field.key,
      fieldLabel: field.label,
      valuePreview: previewText(field.value, 180),
      status,
      confidence: evidenceConfidence(status, evidence, conflicts),
      reasons: evidenceReasons(status, evidence, conflicts),
      sources: evidence,
      conflicts
    };
  }

  function summarizeFieldEvidence(fieldEvidence = []) {
    const items = Array.isArray(fieldEvidence) ? fieldEvidence : [];
    return {
      fieldCount: items.length,
      verifiedCount: items.filter((item) => item.status === "verified").length,
      singleCount: items.filter((item) => item.status === "single").length,
      pendingCount: items.filter((item) => item.status === "pending").length,
      weakCount: items.filter((item) => item.status === "weak").length,
      conflictCount: items.filter((item) => item.status === "conflict").length
    };
  }

  function refreshCompanyNameFieldEvidence(entry = {}, sources = []) {
    const existing = Array.isArray(entry.fieldEvidence) ? entry.fieldEvidence : [];
    const index = existing.findIndex((item) => item?.fieldLabel === "公司名称" && item.status === "weak");
    if (entry?.type !== "公司" || index < 0) return existing;
    const nameField = collectCompanyFields(entry).slice(0, maxFields).find((field) => field.label === "公司名称");
    if (!nameField) return existing;
    const refreshed = evaluateField(nameField, normalizeSourceTexts(sources));
    if (!refreshed?.sources?.length) return existing;
    return existing.map((item, itemIndex) => itemIndex === index ? refreshed : item);
  }

  function findFieldEvidence(field, sourceTexts) {
    if (field.label === "公司名称") {
      return dedupeIndependentEvidence(
        findCompanyNameEvidence(field, sourceTexts, { quoteMaxLength })
      );
    }
    const claims = buildFieldClaims(field);
    const rows = [];
    for (const claim of claims) {
      for (const source of sourceTexts) {
        const evidence = findEvidenceForClaim(claim, [source], { quoteMinLength, quoteMaxLength });
        if (!evidence) continue;
        if (isGarbledQuote(evidence.quote)) continue;
        rows.push({
          sourceId: evidence.sourceId,
          sourceTitle: evidence.sourceTitle,
          sourcePath: evidence.sourcePath,
          sourceTrust: source.sourceTrust,
          quote: evidence.quote,
          claim,
          url: source.url || evidence.url || ""
        });
      }
    }
    const distinctRows = dedupeBy(
      rows,
      (row) => `${row.sourceId}:${row.url}:${normalizeForMatch(row.quote).slice(0, 120)}`
    );
    return dedupeIndependentEvidence(distinctRows);
  }

  return {
    buildFieldEvidence,
    refreshCompanyNameFieldEvidence,
    summarizeFieldEvidence
  };
}

function rankEvidenceByTrust(evidence = []) {
  const trustScore = {
    uploaded_primary: 5,
    official_page: 5,
    media_database: 4,
    unknown: 2,
    search_snippet: 1,
    current_snapshot: 0
  };
  return evidence
    .map((item, index) => ({
      item,
      index,
      score: trustScore[item?.sourceTrust] ?? 2
    }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ item }) => item);
}

function classifyEvidenceStatus(field, evidence = [], conflicts = []) {
  if (conflicts.length) return "conflict";
  if (PENDING_PATTERN.test(String(field.value || ""))) return "pending";
  const primaryEvidence = evidence.filter((item) => PRIMARY_SOURCE_TRUSTS.has(item.sourceTrust));
  const strongEvidence = evidence.filter((item) => isStrongCompanyEvidenceTrust(item.sourceTrust));
  if (primaryEvidence.length >= 1) return "verified";
  if (strongEvidence.length >= 2) return "verified";
  if (strongEvidence.length === 1) return "single";
  if (evidence.length > 0) return "weak";
  return "weak";
}

function evidenceConfidence(status, evidence = [], conflicts = []) {
  if (status === "verified") return Math.min(0.95, 0.72 + evidence.length * 0.06);
  if (status === "single") return 0.58;
  if (status === "pending") return 0.25;
  if (status === "conflict") return Math.max(0.2, 0.45 - conflicts.length * 0.05);
  return 0.15;
}

function evidenceReasons(status, evidence = [], conflicts = []) {
  if (status === "verified") return hasPrimaryCompanyEvidence(evidence) ? ["一手或官方来源支撑"] : ["多来源支撑"];
  if (status === "single") return ["单个可信来源支撑"];
  if (status === "pending") return ["含待核验或未披露信息"];
  if (status === "conflict") return [`发现 ${conflicts.length} 处来源冲突`];
  if (hasOnlyCurrentSnapshotEvidence(evidence)) return ["仅当前正文快照支撑"];
  return ["证据不足"];
}

module.exports = {
  createCompanyEvidenceService,
  collectCompanyFields,
  buildFieldClaims,
  normalizeSourceTexts,
  classifyCompanyEvidenceSource,
  isStrongCompanyEvidenceTrust,
  hasOnlyCurrentSnapshotEvidence,
  isGarbledQuote,
  rankEvidenceByTrust
};
