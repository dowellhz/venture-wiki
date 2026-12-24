"use strict";

function dedupeRepeatedBlocks(text) {
  const blocks = String(text || "")
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}|\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  const seen = new Set();
  const kept = [];
  for (const block of blocks) {
    const key = block.replace(/\s+/g, " ").replace(/^#+\s*/, "").trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    kept.push(block);
  }
  return kept.join("\n\n").trim();
}

module.exports = { dedupeRepeatedBlocks };
