"use strict";

const { createHash } = require("node:crypto");

function mergeCommittedPersonEntry(existing = {}, incoming = {}) {
  const existingProfile = existing.personProfile || {};
  const incomingProfile = incoming.personProfile || {};
  const companyRelations = mergeCompanyRelations(existingProfile.companyRelations || [], incomingProfile.companyRelations || []);
  const currentCompanies = mergeStringArrays(existingProfile.currentCompanies, incomingProfile.currentCompanies);
  const merged = {
    ...existing,
    summary: preferUsefulText(existing.summary, incoming.summary),
    companyIntro: preferUsefulText(existing.companyIntro, incoming.companyIntro),
    sourceIds: mergeStringArrays(existing.sourceIds, incoming.sourceIds),
    tags: mergeStringArrays(existing.tags, incoming.tags),
    evidence: mergeArrayByStableKey(existing.evidence || [], incoming.evidence || []),
    personFacts: mergeArrayByStableKey(existing.personFacts || [], incoming.personFacts || []),
    personProfile: {
      ...existingProfile,
      ...incomingProfile,
      currentCompanies,
      industryCategories: mergeArrayByStableKey(
        existingProfile.industryCategories || [],
        incomingProfile.industryCategories || []
      ),
      companyRelations
    },
    updatedAt: incoming.updatedAt || existing.updatedAt || "",
    versions: [
      {
        at: incoming.updatedAt || new Date().toISOString(),
        by: "系统",
        reason: `入库查重合并：跳过重复人物 ${incoming.id || ""}`
      },
      ...(incoming.versions || []),
      ...(existing.versions || [])
    ].filter(Boolean)
  };
  merged.sections = {
    ...mergeSectionObjects(existing.sections || {}, incoming.sections || {}),
    关联公司: mergeStringArrays(
      currentCompanies,
      companyRelations.flatMap((relation) => relation.companyNames || relation.companyName || [])
    ).join("、")
  };
  return merged;
}

function mergeCompanyRelations(left = [], right = []) {
  const byKey = new Map();
  for (const relation of [...left, ...right]) {
    if (!relation) continue;
    const key = [relation.companyEntryId || relation.companyId || "", relation.companyName || "", relation.role || ""].join(":");
    const current = byKey.get(key) || {};
    byKey.set(key, {
      ...current,
      ...relation,
      companyNames: mergeStringArrays(current.companyNames, relation.companyNames),
      companyNameOptions: mergeStringArrays(current.companyNameOptions, relation.companyNameOptions)
    });
  }
  return Array.from(byKey.values());
}

function mergeSectionObjects(existing = {}, incoming = {}) {
  const merged = { ...(existing || {}) };
  for (const [key, value] of Object.entries(incoming || {})) {
    merged[key] = preferUsefulText(merged[key], value);
  }
  return merged;
}

function preferUsefulText(current = "", incoming = "") {
  const left = String(current || "").trim();
  const right = String(incoming || "").trim();
  if (!right || isMissingInfoText(right)) return left;
  if (!left || isMissingInfoText(left)) return right;
  return right.length > left.length * 1.4 ? right : left;
}

function isMissingInfoText(value = "") {
  return /当前来源未找到|未找到.*可确认信息|可确认信息|需补充材料|人工核验|未披露|未知|暂无|不详/.test(String(value || ""));
}

function mergeArrayByStableKey(...arrays) {
  const result = [];
  const seen = new Set();
  for (const item of arrays.flat()) {
    if (item == null) continue;
    const key = typeof item === "object" ? (item.id || stableHash(item)) : String(item);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

function mergeStringArrays(...arrays) {
  return Array.from(new Set(arrays.flatMap(splitValues).map((item) => String(item || "").trim()).filter(Boolean)));
}

function splitValues(value) {
  if (Array.isArray(value)) return value.flatMap(splitValues);
  return String(value || "").split(/[、;,，；]/).map((item) => item.trim()).filter(Boolean);
}

function stableHash(value) {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

module.exports = { mergeCommittedPersonEntry };
