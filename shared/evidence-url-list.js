"use strict";

function parseHttpEvidenceUrls(value, options = {}) {
  const maxUrls = Math.max(1, Number(options.maxUrls || 5));
  const raw = Array.isArray(value)
    ? value
    : String(value || "").split(/[\s,，;；]+/);
  const urls = [];
  const seen = new Set();
  for (const item of raw) {
    const text = String(item || "").trim();
    if (!text) continue;
    try {
      const parsed = new URL(text);
      if (!["http:", "https:"].includes(parsed.protocol)) continue;
      const normalized = parsed.toString();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      urls.push(normalized);
    } catch {
      continue;
    }
    if (urls.length >= maxUrls) break;
  }
  return urls;
}

module.exports = {
  parseHttpEvidenceUrls
};
