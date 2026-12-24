"use strict";

function tokenize(value = "") {
  const normalized = String(value || "")
    .toLowerCase()
    .replace(/(?:根据|是否|什么|如何|可以|能否)/g, "");
  const words = normalized.match(/[a-z0-9]{2,}|[\u4e00-\u9fa5]{2,}/g) || [];
  const cjkTerms = words
    .filter((word) => /[\u4e00-\u9fa5]/.test(word))
    .flatMap((word) => cjkNgrams(word, { min: 2, max: 4 }));
  return Array.from(new Set([...words, ...cjkTerms]
    .filter((word) => !["是否", "什么", "如何", "可以", "能否", "根据"].includes(word))));
}

function scoreTerms(terms = [], text = "") {
  return terms.reduce((sum, term) => sum + (text.includes(term) ? 2 : 0), 0);
}

function buildSearchText(chunk = {}) {
  const sectionPath = Array.isArray(chunk.sectionPath)
    ? chunk.sectionPath.map((item) => `${item.number || ""} ${item.title || ""} ${item.raw || ""}`).join(" ")
    : "";
  return [
    chunk.sectionNumber,
    chunk.sectionTitle,
    chunk.heading,
    sectionPath,
    chunk.text,
    chunk.quote
  ].filter(Boolean).join(" ");
}

function legalExactScore(question = "", chunk = {}) {
  const normalizedQuestion = normalizeSearchText(question);
  if (!normalizedQuestion) return 0;
  const values = [
    chunk.sectionNumber,
    chunk.sectionTitle,
    chunk.heading,
    ...(Array.isArray(chunk.sectionPath) ? chunk.sectionPath.flatMap((item) => [item.number, item.title, item.raw]) : [])
  ].map(normalizeSearchText).filter(Boolean);
  let score = 0;
  for (const value of values) {
    if (value && normalizedQuestion.includes(value)) score += 16;
  }
  const legalRefs = extractLegalRefs(question);
  for (const ref of legalRefs) {
    if (values.some((value) => value.includes(ref))) score += 24;
  }
  return score;
}

function legalIntentScore(question = "", chunk = {}) {
  const q = String(question || "").toLowerCase();
  const searchText = buildSearchText(chunk).toLowerCase();
  let score = 0;
  if (/定义|是什么意思|什么意思|怎么界定|define|definition|means/.test(q)) {
    if (/\bmeans\b|\bdefined\b|\bdefinition\b|是指|指的是|本法所称/.test(searchText)) score += 18;
    for (const term of tokenize(q).filter((item) => item.length >= 3).slice(0, 12)) {
      if (term && searchText.includes(term)) score += 10;
    }
  }
  return score;
}

function combinedRerankScore(question = "", hit = {}) {
  const text = buildSearchText(hit).toLowerCase();
  return Number(hit.score || 0)
    + Number(hit.exactScore || 0) * 2
    + Number(hit.vectorScore || 0) * 20
    + overlapScore(question, text);
}

function overlapScore(question = "", text = "") {
  const chars = Array.from(new Set(String(question || "").replace(/\s/g, "").split("").filter((char) => /[\u4e00-\u9fa5]/.test(char))));
  if (!chars.length) return 0;
  return chars.reduce((sum, char) => sum + (text.includes(char) ? 0.2 : 0), 0);
}

function cjkNgrams(value = "", { min = 2, max = 4 } = {}) {
  const text = String(value || "");
  if (text.length < min || text.length > 24) return [];
  const grams = [];
  for (let size = min; size <= max; size += 1) {
    for (let index = 0; index + size <= text.length; index += 1) {
      grams.push(text.slice(index, index + size));
    }
  }
  return grams;
}

function extractLegalRefs(value = "") {
  const text = String(value || "");
  const refs = [
    ...(text.match(/§\s*\d+(?:\.\d+)*/g) || []),
    ...(text.match(/\b\d+\s*CFR\s+Part\s+\d+\b/gi) || []),
    ...(text.match(/第[一二三四五六七八九十百千万\d]+条/g) || [])
  ];
  return refs.map(normalizeSearchText).filter(Boolean);
}

function normalizeSearchText(value = "") {
  return String(value || "")
    .replace(/\s+/g, "")
    .replace(/[，。；、,.!?！？;:："'“”‘’（）()【】\[\]\-—_]/g, "")
    .toLowerCase();
}

module.exports = {
  buildSearchText,
  combinedRerankScore,
  legalExactScore,
  legalIntentScore,
  overlapScore,
  scoreTerms,
  tokenize
};
