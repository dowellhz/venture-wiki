"use strict";

function sortLegalCollections(collections = []) {
  return [...(Array.isArray(collections) ? collections : [])].sort(compareLegalCollections);
}

function compareLegalCollections(a = {}, b = {}) {
  const priorityDiff = collectionPriority(a) - collectionPriority(b);
  if (priorityDiff) return priorityDiff;
  const updatedDiff = String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
  if (updatedDiff) return updatedDiff;
  return String(a.name || a.id || "").localeCompare(String(b.name || b.id || ""), "zh-Hans-CN");
}

function collectionPriority(collection = {}) {
  const text = `${collection.name || ""} ${collection.description || ""}`.toLowerCase();
  if (/美国|美國|\bus\b|u\.s\.|united states|cfr|treasury/.test(text)) return 0;
  if (/中国|中國|中华人民共和国|中華人民共和國|\bcn\b|\bprc\b|china/.test(text)) return 1;
  return 2;
}

module.exports = {
  sortLegalCollections,
  collectionPriority
};
