"use strict";

const { entryDisplayType } = require("./relation-entry-type.js");

const DEFAULT_MAX_CHARS = 24_000;
const DEFAULT_SECTION_MAX_CHARS = 6_000;

function buildContentConnectionMaterial(entry = {}, options = {}) {
  const maxChars = positiveInt(options.maxChars, DEFAULT_MAX_CHARS);
  const sectionMaxChars = positiveInt(options.sectionMaxChars, DEFAULT_SECTION_MAX_CHARS);
  const sourceSections = Object.entries(readEntrySections(entry))
    .map(([rawTitle, rawBody]) => ({
      title: cleanText(rawTitle, 120),
      body: serializeBody(rawBody)
    }))
    .filter((item) => item.title && item.body);
  const fairShare = Math.max(800, Math.floor(maxChars / Math.max(1, sourceSections.length)));
  const sections = {};
  let remaining = maxChars;
  for (const item of sourceSections) {
    if (remaining <= 0) break;
    const allowance = Math.min(sectionMaxChars, fairShare, remaining);
    const value = selectBodyWindows(item.body, allowance);
    if (!value) continue;
    sections[item.title] = value;
    remaining -= value.length;
  }
  return {
    entryId: String(entry.id || "").trim(),
    title: String(entry.title || "").trim(),
    displayType: entryDisplayType(entry),
    entryType: String(entry.type || "").trim(),
    researchTemplate: String(entry.researchTemplate || "").trim(),
    updatedAt: String(entry.updatedAt || "").trim(),
    contentHash: String(entry.contentHash || entry.content_hash || "").trim(),
    sections
  };
}

function selectBodyWindows(body, limit) {
  if (body.length <= limit) return body;
  const marker = "\n…[中段省略]…\n";
  const available = Math.max(1, limit - marker.length);
  const headLength = Math.ceil(available * 0.6);
  return `${body.slice(0, headLength)}${marker}${body.slice(-(available - headLength))}`;
}

function readEntrySections(entry = {}) {
  const sections = entry.sections && typeof entry.sections === "object"
    ? { ...entry.sections }
    : {};
  if (String(entry.companyIntro || "").trim()) sections["正文"] = entry.companyIntro;
  if (!Object.keys(sections).length && entry.data && typeof entry.data === "object") {
    sections["结构化内容"] = entry.data;
  }
  return sections;
}

function findMaterialQuote(material = {}, section = "", quote = "") {
  const sectionName = cleanText(section, 120);
  const exactQuote = cleanText(quote, 600);
  const body = String(material.sections?.[sectionName] || "");
  return Boolean(sectionName && exactQuote && body.includes(exactQuote));
}

function serializeBody(value) {
  if (typeof value === "string") return value.replace(/\r\n?/g, "\n").trim();
  if (value && typeof value === "object") return JSON.stringify(value);
  return String(value || "").trim();
}

function cleanText(value, limit) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);
}

function positiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

module.exports = {
  buildContentConnectionMaterial,
  findMaterialQuote
};
