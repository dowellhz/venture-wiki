"use strict";

function compactFallbackText(value, maximum) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= maximum) return text;
  const floor = Math.floor(maximum * 0.65);
  let cut = maximum - 1;
  for (let index = maximum - 1; index >= floor; index -= 1) {
    if (/[。！？；;，,、]/.test(text[index] || "")) {
      cut = index + 1;
      break;
    }
  }
  return `${text.slice(0, cut).trim()}…`;
}

function mergeNumberedFallbackFragments(bullets = []) {
  const merged = [];
  let numbered = "";
  for (const bullet of bullets) {
    const text = String(bullet || "").trim();
    if (!text) continue;
    if (isFallbackInsightStart(text)) {
      if (numbered) merged.push(numbered);
      numbered = text;
      continue;
    }
    if (numbered) {
      numbered = joinFallbackFragments([numbered, text]);
      continue;
    }
    merged.push(text);
  }
  if (numbered) merged.push(numbered);
  return merged;
}

function isFallbackInsightStart(value = "") {
  return /^\d+[.、]\s*/.test(value) || /^Top\s*\d+\s*(?:事件|合计)/i.test(value);
}

function shouldJoinFallbackFragments(bullets = []) {
  if (bullets.length <= 1 || bullets.length > 3) return false;
  return bullets.slice(0, -1).some((bullet) => !/[。！？；]$/.test(String(bullet || "").trim()));
}

function joinFallbackFragments(bullets = []) {
  return bullets.map((bullet) => String(bullet || "").trim()).join("")
    .replace(/\s+([，。！？；、：）])/g, "$1")
    .replace(/([（])\s+/g, "$1")
    .trim();
}

function splitFallbackSentences(value = "") {
  return String(value || "").match(/[^。！？；]+[。！？；]?/g)?.map((item) => item.trim()).filter(Boolean) || [];
}

module.exports = {
  compactFallbackText,
  joinFallbackFragments,
  mergeNumberedFallbackFragments,
  shouldJoinFallbackFragments,
  splitFallbackSentences
};
