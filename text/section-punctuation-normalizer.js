"use strict";

const ORPHAN_LEADING_COMMA_RE = /(^|[\n\r。.!！？?；;])[ \t]*[，,]+[ \t]*/;
const ORPHAN_LEADING_COMMA_GLOBAL_RE = /(^|[\n\r。.!！？?；;])[ \t]*[，,]+[ \t]*/g;

function hasOrphanLeadingComma(value) {
  return ORPHAN_LEADING_COMMA_RE.test(String(value || ""));
}

function stripOrphanLeadingCommas(value) {
  const text = String(value || "");
  if (!hasOrphanLeadingComma(text)) return text;
  return text
    .replace(ORPHAN_LEADING_COMMA_GLOBAL_RE, (_match, boundary) => {
      if (!boundary) return "";
      return boundary === "\n" || boundary === "\r" ? boundary : `${boundary} `;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .trim();
}

function findSectionsWithOrphanLeadingCommas(sections = {}) {
  return Object.entries(sections || {})
    .filter(([, value]) => typeof value === "string" && hasOrphanLeadingComma(value))
    .map(([name]) => name);
}

function normalizeSectionMapLeadingCommas(sections = {}) {
  return Object.fromEntries(Object.entries(sections || {}).map(([name, value]) => [
    name,
    typeof value === "string" ? stripOrphanLeadingCommas(value) : value
  ]));
}

module.exports = {
  hasOrphanLeadingComma,
  stripOrphanLeadingCommas,
  findSectionsWithOrphanLeadingCommas,
  normalizeSectionMapLeadingCommas
};
