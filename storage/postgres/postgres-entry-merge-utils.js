"use strict";

const { createHash } = require("node:crypto");
const {
  generateCompanyAliases,
  normalizeCompanyAliases,
  normalizeCompanyLookupName
} = require("../../shared-company/company-alias-utils.js");
const {
  isCurrentCompanyDirectoryClassificationSignature
} = require("../../shared/company-investment-category-matcher.js");
const { mergeCommittedPersonEntry } = require("../../person/model/person-entry-commit-merge.js");

function findMatchingCompanyEntry(entries = [], record = {}) {
  const candidates = buildCompanyNameCandidates(record);
  if (!candidates.size) return null;
  return (entries || []).find((entry) => {
    if (entry?.type !== "公司" || entry?.status !== "已发布") return false;
    const entryCandidates = buildCompanyNameCandidates(entry);
    if (Array.from(entryCandidates).some((name) => candidates.has(name))) return true;
    return Array.from(candidates).some((name) => Array.from(entryCandidates).some((entryName) => isSafeNestedCompanyName(name, entryName)));
  }) || null;
}

function buildCompanyNameCandidates(record = {}) {
  const values = [
    record.title,
    record.companyIntroData?.basicInfo?.公司名称,
    ...(normalizeCompanyAliases(record.companyAliases || "")),
    ...(normalizeCompanyAliases(record.aliases || "")),
    ...(generateCompanyAliases(record) || [])
  ];
  return new Set(values.map((value) => normalizeCompanyLookupName(value)).filter(Boolean));
}

function isSafeNestedCompanyName(left, right) {
  const a = normalizeCompanyLookupName(left);
  const b = normalizeCompanyLookupName(right);
  if (!a || !b || a === b) return false;
  if (a.length < 2 || b.length < 2) return false;
  if (b.startsWith(a)) return /^[a-z0-9]{1,12}$/i.test(b.slice(a.length));
  if (a.startsWith(b)) return /^[a-z0-9]{1,12}$/i.test(a.slice(b.length));
  return false;
}

function mergeCommittedCompanyEntry(existing = {}, incoming = {}) {
  const sourceIds = mergeStringArrays(existing.sourceIds, incoming.sourceIds);
  const mergedSections = mergeSectionObjects(existing.sections || {}, incoming.sections || {});
  const merged = {
    ...existing,
    summary: preferUsefulText(existing.summary, incoming.summary),
    companyIntro: preferUsefulText(existing.companyIntro, incoming.companyIntro),
    companyIntroData: mergePlainObjects(existing.companyIntroData || {}, incoming.companyIntroData || {}),
    sections: mergedSections,
    formattedSections: mergePlainObjects(existing.formattedSections || {}, incoming.formattedSections || {}),
    fieldEvidence: mergeArrayByStableKey(existing.fieldEvidence || [], incoming.fieldEvidence || []),
    citations: mergePlainObjects(existing.citations || {}, incoming.citations || {}),
    sourceIds,
    tags: mergeStringArrays(existing.tags, incoming.tags),
    companyAliases: mergeStringArrays(existing.companyAliases, incoming.companyAliases, generateCompanyAliases(incoming), generateCompanyAliases(existing)),
    aliases: mergeStringArrays(existing.aliases, incoming.aliases),
    updatedAt: incoming.updatedAt || existing.updatedAt || "",
    versions: [
      { at: incoming.updatedAt || new Date().toISOString(), by: "系统", reason: `入库查重合并：跳过重复公司 ${incoming.id || ""}` },
      ...(incoming.versions || []),
      ...(existing.versions || [])
    ].filter(Boolean)
  };
  const classification = [
    incoming.directoryCategoryClassification,
    existing.directoryCategoryClassification
  ].find((candidate) => (
    candidate
    && isCurrentCompanyDirectoryClassificationSignature(candidate.sourceSignature, merged)
  ));
  if (classification) merged.directoryCategoryClassification = classification;
  else delete merged.directoryCategoryClassification;
  return merged;
}

function reassignRelatedEntryToCommittedCompany(entry = {}, { originalCompany = {}, committedCompany = {} } = {}) {
  if (!entry || entry.type !== "人物" || !originalCompany?.id || !committedCompany?.id || originalCompany.id === committedCompany.id) return entry;
  const next = JSON.parse(JSON.stringify(entry));
  const companyNames = mergeStringArrays([committedCompany.title], committedCompany.companyAliases, committedCompany.aliases, generateCompanyAliases(committedCompany));
  const companyName = committedCompany.title || companyNames[0] || "";
  const rewriteRelation = (relation = {}) => {
    if (relation.companyId !== originalCompany.id && relation.companyEntryId !== originalCompany.id) return relation;
    return {
      ...relation,
      companyId: committedCompany.id,
      companyEntryId: committedCompany.id,
      companyName,
      companyNames: mergeStringArrays(relation.companyNames, companyNames),
      companyNameOptions: mergeStringArrays(relation.companyNameOptions, companyNames)
    };
  };
  next.personProfile = {
    ...(next.personProfile || {}),
    currentCompanies: mergeStringArrays(next.personProfile?.currentCompanies, [companyName]),
    companyRelations: (next.personProfile?.companyRelations || []).map(rewriteRelation)
  };
  next.personFacts = (next.personFacts || []).map((fact) => {
    const value = fact?.value || {};
    const normalizedValue = fact?.normalizedValue || {};
    const shouldRewrite = value.companyEntryId === originalCompany.id || normalizedValue.companyEntryId === originalCompany.id;
    if (!shouldRewrite) return fact;
    return {
      ...fact,
      value: { ...value, companyEntryId: committedCompany.id, organization: value.organization || companyName },
      normalizedValue: { ...normalizedValue, companyEntryId: committedCompany.id, organization: normalizedValue.organization || companyName }
    };
  });
  next.evidence = (next.evidence || []).map((evidence) => (
    evidence?.sourceEntryId === originalCompany.id ? { ...evidence, sourceEntryId: committedCompany.id, sourceName: evidence.sourceName || companyName } : evidence
  ));
  next.sections = {
    ...(next.sections || {}),
    关联公司: mergeStringArrays(next.sections?.关联公司, companyNames).join("、")
  };
  return next;
}

function buildPersonCompanyKeySet(entry = {}) {
  const values = [
    ...(entry.personProfile?.currentCompanies || []),
    ...(entry.personProfile?.companyRelations || []).flatMap((relation) => [
      relation.companyName,
      ...(relation.companyNames || []),
      ...(relation.companyNameOptions || [])
    ]),
    entry.sections?.关联公司 || ""
  ];
  return new Set(values.flatMap(splitCompanyNames).map(normalizeCompanyLookupName).filter(Boolean));
}

function normalizeSourceUsageForCommittedEntry(source = {}, { originalEntryId = "", committedEntryId = "" } = {}) {
  if (!source || !originalEntryId || !committedEntryId || originalEntryId === committedEntryId) return source;
  return {
    ...source,
    usedBy: mergeStringArrays((source.usedBy || []).filter((id) => id !== originalEntryId), [committedEntryId])
  };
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

function mergePlainObjects(left = {}, right = {}) {
  return { ...(left || {}), ...(right || {}) };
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
  return Array.from(new Set(arrays.flatMap(splitCompanyNames).map((item) => String(item || "").trim()).filter(Boolean)));
}

function splitCompanyNames(value) {
  if (Array.isArray(value)) return value.flatMap(splitCompanyNames);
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

module.exports = {
  findMatchingCompanyEntry,
  mergeCommittedCompanyEntry,
  mergeCommittedPersonEntry,
  reassignRelatedEntryToCommittedCompany,
  buildPersonCompanyKeySet,
  normalizeSourceUsageForCommittedEntry,
  mergeStringArrays
};
