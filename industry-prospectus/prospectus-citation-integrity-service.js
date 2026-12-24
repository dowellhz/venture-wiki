"use strict";

const { singleLine } = require("../shared/document-analysis-utils.js");
const {
  assignProspectusCitationIds
} = require("./prospectus-external-source-format-service.js");

function reconcileProspectusCitations(markdown = "", source = {}, externalSources = []) {
  const sources = assignProspectusCitationIds(externalSources);
  const sourceByCitationId = new Map(sources.map((item) => [item.citationId, item]));
  const body = removeReferenceSection(String(markdown || ""));
  const referencedIds = collectCitationIds(body);
  const danglingCitationIds = referencedIds.filter((id) => !sourceByCitationId.has(id));
  const reconciledBody = removeDanglingCitationTokens(body, danglingCitationIds);
  const validReferencedIds = referencedIds.filter((id) => sourceByCitationId.has(id));
  const selected = validReferencedIds.length
    ? referencedIds.map((id) => sourceByCitationId.get(id)).filter(Boolean)
    : sources;
  const referenceLines = buildReferenceLines(source, selected);
  const report = referenceLines.length
    ? `${reconciledBody.trim()}\n\n# 参考来源\n\n${referenceLines.join("\n")}`.trim()
    : reconciledBody.trim();
  return {
    report,
    sources,
    metrics: {
      availableExternalSourceCount: sources.length,
      citedExternalSourceCount: selected.length,
      citedExternalSourceIds: selected.map((item) => item.citationId),
      danglingCitationIds
    }
  };
}

function removeDanglingCitationTokens(markdown = "", citationIds = []) {
  let output = String(markdown || "");
  for (const citationId of citationIds) {
    output = output
      .replace(new RegExp(`\\[${citationId}\\]`, "gu"), "（来源待核验）")
      .replace(new RegExp(`\\b${citationId}\\b`, "gu"), "来源待核验");
  }
  return output;
}

function collectCitationIds(markdown = "") {
  const ids = String(markdown || "").match(/\bW[1-9]\d*\b/gu) || [];
  return Array.from(new Set(ids)).sort(compareCitationIds);
}

function removeReferenceSection(markdown = "") {
  const lines = String(markdown || "").split("\n");
  const output = [];
  let skipping = false;
  for (const line of lines) {
    const heading = line.trim().match(/^(#{1,6})\s+(.+?)\s*$/u);
    if (heading?.[1].length === 1 && /^(?:参考来源|引用来源|资料来源)$/u.test(heading[2])) {
      skipping = true;
      continue;
    }
    if (skipping && heading?.[1].length === 1) skipping = false;
    if (skipping && !line.trim()) continue;
    if (skipping && isReferenceLine(line)) continue;
    if (skipping) skipping = false;
    if (!skipping) output.push(line);
  }
  return output.join("\n").replace(/\n{3,}/gu, "\n\n").trim();
}

function isReferenceLine(line = "") {
  const value = line.trim();
  return /https?:\/\//iu.test(value)
    || /^\[(?:P|W)\d+\]\s+/iu.test(value)
    || /^(?:[-*]|\d+[.)、])\s+\S+/u.test(value);
}

function buildReferenceLines(source = {}, selected = []) {
  const lines = [];
  const prospectusUrl = singleLine(source.resolvedUrl || source.originalUrl);
  if (prospectusUrl) lines.push(`[P1] IPO 招股书. ${prospectusUrl}`);
  for (const item of selected) {
    const title = singleLine(item.title || item.url || "外部补证");
    const url = singleLine(item.url);
    if (!url) continue;
    lines.push(`[${item.citationId}] ${title}. ${url}`);
  }
  return lines;
}

function compareCitationIds(left, right) {
  return Number(String(left).slice(1)) - Number(String(right).slice(1));
}

module.exports = {
  collectCitationIds,
  reconcileProspectusCitations,
  removeDanglingCitationTokens,
  removeReferenceSection
};
