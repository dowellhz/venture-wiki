"use strict";

function collectText(payload) {
  return (Array.isArray(payload?.content) ? payload.content : [])
    .map((block) => typeof block?.text === "string" ? block.text : "")
    .filter(Boolean)
    .join("\n");
}

function extractJsonArray(text) {
  const value = String(text || "").trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  const start = value.indexOf("[");
  const end = value.lastIndexOf("]");
  return start >= 0 && end > start ? value.slice(start, end + 1) : "";
}

function parseJsonObjectFromText(text) {
  const value = String(text || "").trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(value.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

module.exports = {
  collectText,
  extractJsonArray,
  parseJsonObjectFromText
};
