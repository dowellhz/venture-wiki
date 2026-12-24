"use strict";

const DEFAULT_MAX_LENGTH = 1800;
const LEADING_CONTEXT_LENGTH = 700;
const CUE_WINDOW_BEFORE = 180;
const CUE_WINDOW_AFTER = 360;

const EVIDENCE_CUES = [
  /\b(?:founder|co-founder|chief executive officer|ceo|founded)\b/i,
  /\b(?:raised|raises|funding|financing|series\s+[a-z]|seed round|investors?|valuation)\b/i,
  /\b(?:builds?|develops?|provides?|platform|products?|mission|technology)\b/i,
  /\b(?:headquartered|headquarters|based in)\b/i
];

function buildRadarCandidatePageExcerpt(value = "", {
  maxLength = DEFAULT_MAX_LENGTH
} = {}) {
  const text = cleanText(value);
  if (text.length <= maxLength) return text;

  const windows = [{ start: 0, end: Math.min(LEADING_CONTEXT_LENGTH, text.length) }];
  for (const cue of EVIDENCE_CUES) {
    const match = text.match(cue);
    if (!match || !Number.isInteger(match.index)) continue;
    windows.push({
      start: Math.max(0, match.index - CUE_WINDOW_BEFORE),
      end: Math.min(text.length, match.index + match[0].length + CUE_WINDOW_AFTER)
    });
  }

  const chunks = mergeWindows(windows)
    .map(({ start, end }) => text.slice(start, end).trim())
    .filter(Boolean);
  return joinWithinLimit(chunks, maxLength);
}

function mergeWindows(windows = []) {
  const ordered = [...windows].sort((left, right) => left.start - right.start);
  const merged = [];
  for (const window of ordered) {
    const previous = merged.at(-1);
    if (!previous || window.start > previous.end) {
      merged.push({ ...window });
    } else {
      previous.end = Math.max(previous.end, window.end);
    }
  }
  return merged;
}

function joinWithinLimit(chunks = [], maxLength = DEFAULT_MAX_LENGTH) {
  const separator = "\n…\n";
  let result = "";
  for (const chunk of chunks) {
    const prefix = result ? separator : "";
    const remaining = maxLength - result.length - prefix.length;
    if (remaining <= 0) break;
    result += prefix + chunk.slice(0, remaining);
  }
  return result;
}

function cleanText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  buildRadarCandidatePageExcerpt,
  _test: { joinWithinLimit, mergeWindows }
};
