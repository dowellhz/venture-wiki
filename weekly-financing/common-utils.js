"use strict";

const { normalizeCompanyDisplayName: normalizeSharedCompanyDisplayName } = require("../shared/company-name-normalizer.js");
const { isDigestRegion } = require("./weekly-financing-region.js");
const {
  SOURCE_URL_QUERY_POLICY,
  sourceUrlComparisonKey
} = require("../shared/source-url-identity.js");

const SOURCE_COMPARISON_OPTIONS = Object.freeze({ queryPolicy: SOURCE_URL_QUERY_POLICY.DISCARD });

const WEAK_STATUSES = [
  /失败|忽略|抓错|非公司|证据不足|归档|取消|failed|ignored|archived|rejected|cancelled/i
];

function buildLookupContext({ entries = [], sources = [], usCompanies = [] } = {}) {
  const entriesById = new Map();
  const entriesByName = new Map();
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.id) entriesById.set(String(entry.id), entry);
    for (const name of [entry.title, entry.companyName, ...normalizeStringList(entry.companyAliases), ...normalizeStringList(entry.aliases)]) {
      const key = identityKey(name);
      if (key && !entriesByName.has(key)) entriesByName.set(key, entry);
    }
  }
  const sourcesById = new Map();
  for (const source of sources) {
    if (source?.id) sourcesById.set(String(source.id), source);
  }
  const usCompaniesById = new Map();
  const usCompaniesByName = new Map();
  for (const company of usCompanies) {
    if (!company || typeof company !== "object") continue;
    if (company.id) usCompaniesById.set(String(company.id), company);
    for (const name of [company.title, company.nameEn, company.companyName, ...normalizeStringList(company.aliases)]) {
      const key = identityKey(name);
      if (key && !usCompaniesByName.has(key)) usCompaniesByName.set(key, company);
    }
  }
  return { entriesById, entriesByName, sourcesById, usCompaniesById, usCompaniesByName };
}

function normalizeDateWindow({ from = "", to = "", now = new Date() } = {}) {
  const endDate = to ? parseDateEnd(to) : endOfDay(now);
  const startDate = from ? parseDateStart(from) : startOfDay(new Date(endDate.getTime() - 6 * 24 * 60 * 60 * 1000));
  return { from: startDate, to: endDate, fromDate: normalizeDateOnly(startDate), toDate: normalizeDateOnly(endDate) };
}

function findEntryForCandidate(candidate = {}, context = {}) {
  for (const id of [candidate.publishedEntryId, candidate.entryId].filter(Boolean)) {
    const entry = context.entriesById?.get(String(id));
    if (entry) return entry;
  }
  return context.entriesByName?.get(identityKey(candidate.companyName || candidate.name || candidate.title)) || null;
}

function findUsCompanyForCandidate(candidate = {}, context = {}) {
  for (const id of [candidate.publishedUsCompanyId, candidate.publishedEntryId, candidate.entryId, candidate.companyId].filter(Boolean)) {
    const company = context.usCompaniesById?.get(String(id));
    if (company) return company;
  }
  return context.usCompaniesByName?.get(identityKey(candidate.nameEn || candidate.companyName || candidate.name || candidate.title)) || null;
}

function collectRelatedSources(candidate = {}, entry = null, context = {}) {
  const sourceIds = dedupeStrings([
    ...normalizeStringList(candidate.sourceIds),
    ...normalizeStringList(candidate.sourceId),
    ...normalizeStringList(entry?.sourceIds)
  ]);
  return sourceIds.map((id) => context.sourcesById?.get(id)).filter(Boolean);
}

function collectSourceTitles(candidate = {}, relatedSources = []) {
  return dedupeStrings(repairTitleFragments([
    ...normalizeTitleList(candidate.sourceTitle),
    ...normalizeTitleList(candidate.sourceTitles),
    ...relatedSources.flatMap((source) => normalizeTitleList(source.title || source.sourceTitle || ""))
  ]));
}

function pickEventDate(object = {}, fields = []) {
  for (const field of fields) {
    const date = parseDate(object?.[field]);
    if (date) return date;
  }
  return null;
}

function isDateInWindow(date, window = {}) {
  if (!date || !window.from || !window.to) return false;
  const time = date.getTime();
  return time >= window.from.getTime() && time <= window.to.getTime();
}

function parseDate(value) {
  if (!value) return null;
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date : null;
  }
  const text = String(value || "").trim();
  if (!text) return null;
  const chineseDate = text.match(/^(\d{4})年\s*(\d{1,2})月(?:\s*(\d{1,2})日)?$/u);
  if (chineseDate) {
    const date = new Date(Date.UTC(Number(chineseDate[1]), Number(chineseDate[2]) - 1, Number(chineseDate[3] || 1), 12, 0, 0, 0));
    return Number.isFinite(date.getTime()) ? date : null;
  }
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T12:00:00Z` : text;
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? date : null;
}

function parseDateStart(value) {
  const text = String(value || "").trim();
  const date = parseDate(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00Z` : text);
  return startOfDay(date || new Date());
}

function parseDateEnd(value) {
  const text = String(value || "").trim();
  const date = parseDate(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T23:59:59.999Z` : text);
  return endOfDay(date || new Date());
}

function startOfDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0, 0));
}

function endOfDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999));
}

function normalizeDateOnly(value) {
  const date = parseDate(value);
  return date ? date.toISOString().slice(0, 10) : "";
}

function isExcludedStatus(...values) {
  const text = values.map((value) => String(value || "")).join(" ");
  return WEAK_STATUSES.some((pattern) => pattern.test(text));
}

function isSuccessfulRadarCandidate(candidate = {}) {
  if (candidate.publishedEntryId || candidate.entryId || candidate.publishedUsCompanyId || candidate.linkedEntryId) return true;
  const text = [candidate.status, candidate.autoIngestStatus, candidate.ingestStatus, candidate.publishStatus].join(" ");
  return /succeeded|success|completed|done|published|已发布|已入库|已生成|入库成功|生成成功/i.test(text);
}

function normalizeEventStatus(status, entry) {
  if (entry?.id || /succeeded|published|已发布|已入库|已生成/i.test(String(status || ""))) return "published";
  if (/running|入库中/i.test(String(status || ""))) return "running";
  if (/new|新公司|discovered/i.test(String(status || ""))) return "discovered";
  return "generated";
}

function getEntryBasicInfo(entry, key) {
  return entry?.companyIntroData?.basicInfo?.[key] || entry?.formattedSections?.公司基本信息?.fields?.[key] || "";
}

function getEntrySectionText(entry, sectionTitle) {
  const section = entry?.formattedSections?.[sectionTitle];
  if (typeof section === "string") return section;
  return section?.text || section?.content || "";
}

function normalizeStringList(value) {
  if (Array.isArray(value)) return value.flatMap(normalizeStringList);
  if (value && typeof value === "object") return value.name || value.title ? normalizeStringList(value.name || value.title) : [];
  return String(value || "").split(/[、,，;；\n]/u).map(cleanText).filter(Boolean);
}

function normalizeTitleList(value) {
  if (Array.isArray(value)) return value.flatMap(normalizeTitleList);
  if (value && typeof value === "object") return normalizeTitleList(value.title || value.sourceTitle || "");
  const text = cleanText(value);
  return text ? [text] : [];
}

function repairTitleFragments(values = []) {
  const result = [];
  for (let index = 0; index < values.length; index += 1) {
    const current = String(values[index] || "");
    const next = String(values[index + 1] || "");
    if (/&#\d+$/.test(current) && next) {
      result.push(`${current};${next}`);
      index += 1;
    } else {
      result.push(current);
    }
  }
  return result;
}

function extractUrls(value) {
  if (Array.isArray(value)) return value.flatMap(extractUrls);
  if (value && typeof value === "object") {
    return [...extractUrls(value.url || value.sourceUrl || value.website || value.path), ...extractUrls(value.publicPages), ...extractUrls(value.sources)];
  }
  return String(value || "").split(/\s+|[，,；;]/u).map((item) => item.trim()).filter((item) => /^https?:\/\//i.test(item));
}

function normalizeArray(value) {
  return Array.isArray(value) ? value : [];
}

function dedupeStrings(values = []) {
  const result = [];
  const seen = new Set();
  for (const value of values.map(cleanText).filter(Boolean)) {
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function cleanText(value) {
  return decodeBasicHtmlEntities(String(value || "")).replace(/\s+/g, " ").trim();
}

function cleanIndustry(value) {
  let text = cleanText(value).replace(/^所属行业[:：]\s*/u, "");
  if (!text || /^未披露$/u.test(text)) return "";
  text = text.split(/新闻|来源|公司名称|融资日期/u)[0].trim();
  if (/^未披露\b/u.test(text)) return "";
  return text.length > 32 ? `${text.slice(0, 31)}…` : text;
}

function truncate(value, maxLength) {
  const text = cleanText(value);
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function cleanId(value) {
  const text = String(value || "").trim();
  return text.replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || Math.random().toString(36).slice(2);
}

function identityKey(value) {
  return cleanText(value).normalize("NFKC").toLowerCase()
    .replace(/[’']/g, "")
    .replace(/\b(incorporated|inc|corp|corporation|company|co|llc|ltd|limited)\b\.?/g, "")
    .replace(/[（(].*?[）)]/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrlForIdentity(url = "") {
  return sourceUrlComparisonKey(url, SOURCE_COMPARISON_OPTIONS);
}

function numberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeCompanyDisplayName(value = "") {
  return normalizeSharedCompanyDisplayName(cleanText(value));
}

function decodeBasicHtmlEntities(value = "") {
  return String(value || "")
    .replace(/&#(\d+);/g, (_, code) => {
      const number = Number(code);
      return Number.isFinite(number) ? String.fromCodePoint(number) : _;
    })
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

module.exports = { buildLookupContext, cleanId, cleanIndustry, cleanText, collectRelatedSources, collectSourceTitles, dedupeStrings, extractUrls, findEntryForCandidate, findUsCompanyForCandidate, getEntryBasicInfo, getEntrySectionText, identityKey, isDateInWindow, isDigestRegion, isExcludedStatus, isSuccessfulRadarCandidate, normalizeArray, normalizeCompanyDisplayName, normalizeDateOnly, normalizeDateWindow, normalizeEventStatus, normalizeStringList, normalizeTitleList, normalizeUrlForIdentity, numberOrNull, parseDate, pickEventDate, truncate };
