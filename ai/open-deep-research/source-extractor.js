"use strict";

const { extractMarkdownFigures } = require("../../shared/figure-extraction-service.js");

function extractSources(raw) {
  const sources = [];
  const seen = new Set();
  const push = (source = {}) => {
    const url = String(source.url || source.href || "").trim();
    const title = String(source.title || source.name || url || "").trim();
    const key = url || title;
    if (!key || seen.has(key)) return;
    seen.add(key);
    sources.push({
      title,
      url,
      rawText: String(source.rawText || source.text || "").trim(),
      rawMarkdown: String(source.rawMarkdown || source.markdown || "").trim(),
      searchSummary: String(source.searchSummary || source.summary || source.snippet || "").trim()
    });
  };
  collectSourceObjects(raw).forEach(push);
  collectResearchTexts(raw).flatMap(extractTextSources).forEach(push);
  return sources.slice(0, 80);
}

function extractFigures(raw) {
  return extractSources(raw).flatMap((source) => extractMarkdownFigures(source.rawMarkdown, {
    sourceUrl: source.url,
    sourceTitle: source.title
  })).slice(0, 40);
}

function collectSourceObjects(value) {
  const result = [];
  const seen = new Set();
  const queue = [value];
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    if (typeof current.url === "string" || typeof current.href === "string") result.push(current);
    for (const item of Object.values(current)) {
      if (Array.isArray(item)) queue.push(...item.filter((child) => child && typeof child === "object"));
      else if (item && typeof item === "object") queue.push(item);
    }
  }
  return result;
}

function collectResearchTexts(value = {}) {
  const values = value?.values && typeof value.values === "object" ? value.values : value;
  const texts = [];
  for (const key of ["raw_notes", "notes"]) {
    for (const item of Array.isArray(values?.[key]) ? values[key] : []) {
      if (typeof item === "string" && item.trim()) texts.push(item);
    }
  }
  for (const message of Array.isArray(values?.supervisor_messages) ? values.supervisor_messages : []) {
    const type = String(message?.type || message?.role || "").toLowerCase();
    const name = String(message?.name || "").toLowerCase();
    if (type !== "tool" && name !== "conductresearch") continue;
    if (typeof message?.content === "string" && message.content.trim()) texts.push(message.content);
  }
  return texts;
}

function extractTextSources(text = "") {
  const value = String(text || "");
  const sources = [];
  const markdownTitles = new Map();
  for (const match of value.matchAll(/\[([^\]\n]{1,240})\]\((https?:\/\/[^)\s]+)\)/g)) {
    markdownTitles.set(cleanUrl(match[2]), cleanText(match[1]));
  }
  for (const match of value.matchAll(/https?:\/\/[^\s<>()\]]+/g)) {
    const url = cleanUrl(match[0]);
    if (!url) continue;
    const context = cleanText(value.slice(Math.max(0, match.index - 180), match.index + match[0].length + 220));
    sources.push({
      title: markdownTitles.get(url) || url,
      url,
      rawText: context,
      searchSummary: context
    });
  }
  return sources;
}

function cleanUrl(value) {
  return String(value || "").trim().replace(/[，。；：、,.!?'"\u2019\u201d]+$/u, "");
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  extractFigures,
  extractSources,
  extractTextSources
};
