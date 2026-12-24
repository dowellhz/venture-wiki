"use strict";

const { normalizeCompactMarkdownTables } = require("./markdown-table-normalizer.js");

function createFinalWikiTextFormatter({
  normalizeWikiText,
  splitSectionFragments
} = {}) {
  function formatFinalWikiText(text, options = {}) {
    const normalized = normalizeWikiText(text, { keepParagraphs: true });
    if (!normalized) return "";
    if (options.singleLine) return normalized.replace(/\s*\n+\s*/g, " ").replace(/\s{2,}/g, " ").trim();
    const maxParagraphLength = options.maxParagraphLength || 280;
    return splitFinalWikiBlocks(normalized)
      .map((block) => formatFinalWikiBlock(block, maxParagraphLength))
      .filter(Boolean)
      .join("\n\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function normalizeMarkdownTableSectionText(text) {
    return normalizeCompactMarkdownTables(String(text || "").replace(/\r/g, ""))
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function splitFinalWikiBlocks(text) {
    const blocks = [];
    let tableLines = [];
    for (const line of String(text || "").split(/\n+/)) {
      const value = line.trim();
      if (!value) continue;
      if (/^\|.*\|$/.test(value)) {
        tableLines.push(value);
        continue;
      }
      if (tableLines.length) {
        blocks.push(tableLines.join("\n"));
        tableLines = [];
      }
      blocks.push(value);
    }
    if (tableLines.length) blocks.push(tableLines.join("\n"));
    return blocks;
  }

  function hasMarkdownTable(text) {
    return /\n\s*\|.+\|\s*\n\s*\|[\s:|-]+\|\s*(?:\n|$)/.test(`\n${String(text || "")}`);
  }

  function formatFinalWikiBlock(block, maxParagraphLength) {
    const raw = String(block || "").trim();
    if (/^\|.*\|$/m.test(raw) && raw.split("\n").every((line) => /^\s*\|.*\|\s*$/.test(line))) {
      return raw
        .split("\n")
        .map((line) => line.trim())
        .join("\n");
    }
    const value = raw.replace(/\s+/g, " ").trim();
    if (!value) return "";
    if (/^(#{1,6}\s+|[-*]\s+|\d+\.\s+|!\[[^\]]*]\(|\|)/.test(value)) return value;
    const fragments = splitSectionFragments(value);
    if (fragments.length <= 1) return value;
    const paragraphs = [];
    let current = "";
    for (const fragment of fragments) {
      const next = `${current}${current ? " " : ""}${fragment}`.trim();
      if (current && next.length > maxParagraphLength) {
        paragraphs.push(current.trim());
        current = fragment;
      } else {
        current = next;
      }
    }
    if (current) paragraphs.push(current.trim());
    return paragraphs.join("\n\n");
  }

  function stripMarkdownTableRows(text) {
    return String(text || "")
      .split(/\n+/)
      .filter((line) => !/^\s*\|.*\|\s*$/.test(line))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  return {
    formatFinalWikiText,
    normalizeMarkdownTableSectionText,
    splitFinalWikiBlocks,
    hasMarkdownTable,
    formatFinalWikiBlock,
    stripMarkdownTableRows
  };
}

module.exports = {
  createFinalWikiTextFormatter
};
