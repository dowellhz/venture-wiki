"use strict";

const {
  PAPER_INTERPRETATION_CONTRACT_VERSION,
  PAPER_ANALYSIS_SECTIONS,
  PAPER_EVIDENCE_TYPES,
  PAPER_TYPE_OPTIONS
} = require("./paper-interpretation-contract.js");

function buildPaperInterpretationSnapshot(markdown = "") {
  const sections = splitTopLevelSections(markdown);
  const conclusion = sections.get("30秒结论") || "";
  const claims = parseClaimEvidenceMatrix(sections.get("关键结论与成立条件") || "");
  return {
    contractVersion: PAPER_INTERPRETATION_CONTRACT_VERSION,
    paperType: readMarkedValue(conclusion, "论文类型", PAPER_TYPE_OPTIONS),
    sections: PAPER_ANALYSIS_SECTIONS.filter((section) => sections.has(section)),
    claims,
    evidenceTypes: PAPER_EVIDENCE_TYPES.filter((type) => claims.some((claim) => claim.evidenceType.includes(type)))
  };
}

function splitTopLevelSections(markdown = "") {
  const result = new Map();
  let current = "";
  let buffer = [];
  for (const line of String(markdown || "").split(/\n/)) {
    const match = line.match(/^#\s+(.+?)\s*$/u);
    if (match) {
      if (current) result.set(current, buffer.join("\n").trim());
      current = match[1].trim();
      buffer = [];
      continue;
    }
    if (current) buffer.push(line);
  }
  if (current) result.set(current, buffer.join("\n").trim());
  return result;
}

function parseClaimEvidenceMatrix(section = "") {
  const rows = String(section || "").split(/\n/)
    .map(parseMarkdownTableRow)
    .filter(Boolean);
  if (!rows.length) return [];
  const headerIndex = rows.findIndex((row) => row[0] === "结论" && row[1] === "证据类型");
  if (headerIndex < 0) return [];
  return rows.slice(headerIndex + 1)
    .filter((row) => !row.every((cell) => /^:?-{3,}:?$/u.test(cell)))
    .filter((row) => row.length >= 5 && row[0])
    .map((row) => ({
      conclusion: row[0],
      evidenceType: row[1],
      conditions: row[2],
      uncovered: row[3],
      location: row[4]
    }));
}

function parseMarkdownTableRow(line = "") {
  const text = String(line || "").trim();
  if (!text.startsWith("|") || !text.endsWith("|")) return null;
  return text.slice(1, -1).split("|").map((cell) => cell.trim());
}

function readMarkedValue(section, label, allowedValues) {
  const line = String(section || "").split(/\n/)
    .map((item) => item
      .replace(/^[-+*]\s+/u, "")
      .replace(/(?:\*\*|__|`)/gu, "")
      .trim())
    .find((item) => item.startsWith(`${label}：`) || item.startsWith(`${label}:`));
  if (!line) return "";
  const value = line.slice(label.length + 1).trim();
  return allowedValues.find((item) => value === item || value.startsWith(`${item}（`) || value.startsWith(`${item} (`)) || "";
}

module.exports = {
  buildPaperInterpretationSnapshot,
  parseClaimEvidenceMatrix,
  splitTopLevelSections
};
