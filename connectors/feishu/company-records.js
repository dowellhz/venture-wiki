const {
  companyAliasCandidates,
  normalizeAsciiAlias,
  matchCompanyAlias,
  selectCompanyMatch,
  normalizeCompanyLookupName
} = require("../../shared-company/company-alias-utils.js");
const { isPublishedIndustryReport } = require("./report-search.js");
const {
  extractCompanyName,
  extractCompanyQueryCommand
} = require("./text-utils.js");

function resolveEntryForSourceCommand({ event, state, text, activeContext }) {
  const explicit = extractCompanyName(text) || extractCompanyQueryCommand(event);
  if (explicit) return findCompanyRecord(state, explicit, { kind: "entry" });
  if (activeContext?.entryId) {
    const entry = (state.entries || []).find((item) => item.id === activeContext.entryId);
    if (entry) return { kind: "entry", item: entry };
  }
  return null;
}

function findCompanyEntry(state, companyName) {
  return findCompanyRecord(state, companyName, { entriesOnly: true })?.item;
}

function findIndustryReportById(state, entryId) {
  const id = String(entryId || "").trim();
  if (!id) return null;
  return (state?.entries || []).find((entry) => isPublishedIndustryReport(entry) && entry.id === id) || null;
}

function findCompanyRecord(state, companyName, options = {}) {
  return resolveCompanyRecord(state, records => matchCompanyAlias(records, companyName, { allowAsciiFallback: true }), options);
}

function findCompanyMentionRecord(state, text, options = {}) {
  const content = String(text || "");
  if (!content.trim()) return null;
  return resolveCompanyRecord(state, records => findBestCompanyMention(records, content), options);
}

function resolveCompanyRecord(state, match, options) {
  const entries = (state?.entries || []).filter(entry => entry.type === "公司" && entry.status === "已发布");
  const entry = match(entries);
  if (entry.record) return { kind: "entry", item: entry.record };
  if (entry.ambiguous || options.entriesOnly) return null;
  const draft = match((state?.drafts || []).filter(item => item.type === "公司"));
  return draft.record ? { kind: "draft", item: draft.record } : null;
}

function findBestCompanyMention(records, text) {
  const normalizedText = normalizeCompanyLookupName(text);
  const asciiText = String(text || "").toLowerCase();
  const scored = records
    .map((record) => {
      let score = 0;
      for (const alias of companyAliasCandidates(record)) {
        const normalizedAlias = normalizeCompanyLookupName(alias);
        if (normalizedAlias && normalizedAlias.length >= 2 && normalizedText.includes(normalizedAlias)) {
          score = Math.max(score, Math.min(100, 60 + normalizedAlias.length));
        }
        const asciiAlias = normalizeAsciiAlias(alias);
        if (asciiAlias && new RegExp(`\\b${escapeRegExp(asciiAlias)}\\b`, "i").test(asciiText)) {
          score = Math.max(score, 95);
        }
      }
      return { record, score };
    });
  return selectCompanyMatch(scored);
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function namesMatch(a, b) {
  const left = normalizeCompanyLookupName(a);
  const right = normalizeCompanyLookupName(b);
  return Boolean(left && right && left === right);
}

module.exports = {
  companyAliasCandidates,
  findCompanyEntry,
  findCompanyMentionRecord,
  findCompanyRecord,
  findIndustryReportById,
  namesMatch,
  normalizeCompanyLookupName,
  resolveEntryForSourceCommand
};
