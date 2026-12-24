"use strict";

function hashEmbedding(text, dimensions = 256) {
  const vector = new Array(dimensions).fill(0);
  const tokens = tokenize(text);
  for (const token of tokens) {
    const hash = hashToken(token);
    const index = Math.abs(hash) % dimensions;
    vector[index] += hash < 0 ? -1 : 1;
  }
  return normalizeVector(vector);
}

function tokenize(text) {
  const value = String(text || "").toLowerCase();
  const latin = value.match(/[a-z0-9][a-z0-9._-]{1,}/g) || [];
  const chinese = value.replace(/[^\u4e00-\u9fa5]/g, "");
  const grams = [];
  for (let index = 0; index < chinese.length; index += 1) {
    grams.push(chinese.slice(index, index + 2));
    if (index + 3 <= chinese.length) grams.push(chinese.slice(index, index + 3));
  }
  return [...latin, ...grams].filter((item) => item.length >= 2);
}

function hashToken(token) {
  let hash = 2166136261;
  for (let index = 0; index < token.length; index += 1) {
    hash ^= token.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash | 0;
}

function normalizeVector(vector) {
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => value / norm);
}

function cosineSimilarity(a, b) {
  const length = Math.min(a.length, b.length);
  let score = 0;
  for (let index = 0; index < length; index += 1) {
    score += Number(a[index] || 0) * Number(b[index] || 0);
  }
  return score;
}

function keywordSimilarity(query, text) {
  const queryTokens = new Set(tokenize(query));
  const textTokens = new Set(tokenize(text));
  if (!queryTokens.size || !textTokens.size) return 0;
  let hits = 0;
  for (const token of queryTokens) {
    if (textTokens.has(token)) hits += 1;
  }
  return hits / Math.sqrt(queryTokens.size * textTokens.size);
}

module.exports = {
  cosineSimilarity,
  hashEmbedding,
  keywordSimilarity,
  normalizeVector,
  tokenize
};
