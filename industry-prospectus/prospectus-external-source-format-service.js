"use strict";

const {
  clipDocumentText,
  singleLine
} = require("../shared/document-analysis-utils.js");
const { enrichProspectusSourceQuality } = require("./prospectus-source-quality-service.js");

function formatExternalSources(sources = []) {
  if (!Array.isArray(sources) || !sources.length) return "未获得可核验外部补证；不得强行扩展外部结论。";
  return assignProspectusCitationIds(sources).map((source) => {
    const enriched = enrichProspectusSourceQuality(source);
    return [
      `[${source.citationId}] [${enriched.sourceTier}/${enriched.independence}] ${singleLine(source.title || source.url || "外部来源")}`,
      source.url ? `URL：${source.url}` : "",
      source.publishedAt ? `发布日期：${source.publishedAt}` : "",
      source.lanes?.length || source.sections?.length || source.lane || source.section
        ? `核验通道：${[...(source.lanes || []), ...(source.sections || []), source.lane, source.section].filter(Boolean).join("、")}`
        : "",
      source.artifactTypes?.length || source.artifactType
        ? `材料类型：${[...(source.artifactTypes || []), source.artifactType].filter(Boolean).join("、")}`
        : "",
      source.evidencePolicy
        ? `使用策略：${source.evidencePolicy.riskLevel || "low"} 风险；单一来源可用；${source.evidencePolicy.requiresStrongEvidenceForConclusion ? "弱来源仅作带归因补充" : "可用于补充正文"}`
        : "",
      source.snippet ? `摘要：${clipDocumentText(source.snippet, 900)}` : ""
    ].filter(Boolean).join("\n");
  }).join("\n\n");
}

function normalizeExternalReferenceSources(sources = []) {
  return assignProspectusCitationIds(sources).map((source) => ({
    citationId: source.citationId,
    title: source.title || source.url || "外部补证",
    url: source.url || "",
    searchSummary: source.snippet || source.summary || "",
    sourceTier: source.sourceTier || "",
    independence: source.independence || "",
    evidencePolicy: source.evidencePolicy || null,
    lanes: source.lanes || [],
    sections: source.sections || [],
    coverageKeys: source.coverageKeys || [],
    artifactTypes: source.artifactTypes || []
  })).filter((source) => source.url);
}

function assignProspectusCitationIds(sources = []) {
  const values = (Array.isArray(sources) ? sources : []).map((source) => ({ ...source }));
  const used = new Set();
  for (const source of values) {
    const citationId = normalizeCitationId(source.citationId);
    if (!citationId || used.has(citationId)) {
      source.citationId = "";
      continue;
    }
    source.citationId = citationId;
    used.add(citationId);
  }
  let next = 1;
  for (const source of values) {
    if (source.citationId) continue;
    while (used.has(`W${next}`)) next += 1;
    source.citationId = `W${next}`;
    used.add(source.citationId);
    next += 1;
  }
  return values;
}

function normalizeCitationId(value = "") {
  const match = singleLine(value).toUpperCase().match(/^W([1-9]\d*)$/u);
  return match ? `W${Number(match[1])}` : "";
}

function buildPublicPages(source = {}, externalSources = []) {
  const rows = [
    source.originalUrl ? { title: "IPO 招股书", url: source.originalUrl } : null,
    source.resolvedUrl && source.resolvedUrl !== source.originalUrl
      ? { title: "招股书 PDF", url: source.resolvedUrl }
      : null,
    ...normalizeExternalReferenceSources(externalSources)
  ].filter(Boolean);
  const seen = new Set();
  return rows.filter((row) => row.url && !seen.has(row.url) && seen.add(row.url));
}

module.exports = {
  assignProspectusCitationIds,
  formatExternalSources,
  normalizeExternalReferenceSources,
  buildPublicPages
};
