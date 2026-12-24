"use strict";

const crypto = require("node:crypto");

function normalizeDocumentText(value) {
  return String(value || "").replace(/\r\n?/g, "\n").replace(/\u0000/g, "").trim();
}

function singleLine(value) {
  return normalizeDocumentText(value).replace(/\s+/g, " ").trim();
}

function clipDocumentText(value, max = 4000) {
  const text = normalizeDocumentText(value);
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 20)).trim()}\n\n[内容已截断]`;
}

function hashDocumentValue(value, prefix = "document") {
  return `${prefix}_${crypto.createHash("sha1").update(String(value || "")).digest("hex").slice(0, 16)}`;
}

function nowIso(now = () => new Date().toISOString()) {
  return String(now());
}

module.exports = {
  normalizeDocumentText,
  singleLine,
  clipDocumentText,
  hashDocumentValue,
  nowIso
};
