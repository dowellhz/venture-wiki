"use strict";

const path = require("node:path");
const {
  companyReferenceUrl,
  resolveWeeklyCompanyReference
} = require("./company-reference.js");
const { buildWeeklyFinancingEntryTitle } = require("./weekly-financing-digest-signals.js");
const { normalizeWeeklyDigestRegion } = require("./weekly-financing-region.js");
const { ENTRY_STATES, setInitialEntryStatus } = require("../entry/entry-state-machine.js");

function buildWeeklyFinancingBriefEntry({ id, from, to, report, digest = {}, result = {}, args = {}, now = new Date().toISOString(), repoRoot = "", digestDir = "", linkedReport = "" } = {}) {
  digest = normalizeWeeklyDigestRegion(digest);
  const title = String(args.title || buildWeeklyFinancingEntryTitle("weekly", { from, to })).trim();
  const body = String(linkedReport || report || "").trim();
  return {
    id,
    title,
    type: "速递",
    status: "已发布",
    summary: buildSummary(body, digest),
    companyIntro: body,
    sections: {},
    renderMode: "markdown",
    sourceIds: [],
    tags: ["投融资速递", "周报"],
    researchTemplate: "weekly_financing",
    researchPlan: {
      engine: "open_deep_research",
      template: "weekly_financing",
      renderMode: "markdown",
      threadId: result.threadId || "",
      assistantId: result.assistantId || "",
      quality: result.quality || null,
      from,
      to,
      digestId: digest.id || ""
    },
    weeklyFinancing: {
      from,
      to,
      digestId: digest.id || "",
      eventCount: countDigestEvents(digest),
      events: buildWeeklyFinancingRelationEvents(digest),
      cnEvents: Array.isArray(digest.cnEvents) ? digest.cnEvents.length : 0,
      overseasEvents: Array.isArray(digest.overseasEvents) ? digest.overseasEvents.length : 0,
      outputDir: repoRoot && digestDir ? path.relative(repoRoot, digestDir).split(path.sep).join("/") : ""
    },
    financingGrowth: normalizeFinancingGrowth(digest.financingGrowth),
    reportCharts: normalizeReportCharts(digest.reportCharts),
    createdAt: String(args.createdAt || digest.generatedAt || result.completedAt || now),
    ingestedAt: String(args.ingestedAt || digest.generatedAt || result.completedAt || now),
    updatedAt: now
  };
}

function buildWeeklyFinancingBriefDraft(entry = {}) {
  const draftId = `draft_${String(entry.id || "").trim()}`;
  if (draftId === "draft_") throw new Error("weekly financing entry id required");
  return {
    ...setInitialEntryStatus({ ...entry, id: draftId }, ENTRY_STATES.DRAFT),
    lifecycleStatus: ENTRY_STATES.DRAFT,
    confidence: "研究和质量检查已通过，等待原子发布提交",
    data: { ...(entry.data || {}), finalEntryCandidateId: entry.id },
    researchPlan: { ...(entry.researchPlan || {}), autoPublishEligible: true }
  };
}

function normalizeFinancingGrowth(value) {
  return value && typeof value === "object" ? value : null;
}

function normalizeReportCharts(value) {
  return value && typeof value === "object" ? value : null;
}

function countDigestEvents(digest = {}) {
  return (Array.isArray(digest.cnEvents) ? digest.cnEvents.length : 0)
    + (Array.isArray(digest.overseasEvents) ? digest.overseasEvents.length : 0);
}

function buildSummary(report = "", digest = {}) {
  const text = String(report || "").replace(/\r/g, "");
  const match = text.match(/^#\s*(?:本周投资简报|摘要)\s*$([\s\S]*?)(?=^#\s+)/m);
  const body = String(match?.[1] || "")
    .replace(/^#+\s+.*$/gm, "")
    .replace(/\*\*/g, "")
    .replace(/\[[^\]]+\]\([^)]*\)/g, "")
    .replace(/^\|.*\|$/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (body) return body.slice(0, 180);
  const explicit = String(digest?.summaryBullets?.[0] || "").trim();
  if (explicit) return explicit;
  return text
    .replace(/^#+\s+.*$/gm, "")
    .replace(/\*\*/g, "")
    .replace(/\[[^\]]+\]\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

async function linkWeeklyReportCompanies(report = "", digest = {}, store) {
  const links = new Map();
  for (const event of collectDigestEvents(digest)) {
    addCompanyLink(links, event.companyName || event.displayName, companyUrlForEvent(event));
    addCompanyLink(links, event.displayName, companyUrlForEvent(event));
  }

  await addStoreCompanyLinks(links, report, store);
  return applyCompanyLinks(report, links);
}

function collectDigestEvents(digest = {}) {
  const keys = [
    "cnEvents",
    "overseasEvents",
    "backfillEvents",
    "keyCompanies",
    "topAmountEvents",
    "earlyStageEvents",
    "overseasTopAmountEvents",
    "cnTopAmountEvents",
    "overseasEarlyStageEvents",
    "cnEarlyStageEvents"
  ];
  const events = [];
  const seen = new Set();
  for (const key of keys) {
    for (const event of Array.isArray(digest[key]) ? digest[key] : []) {
      const id = [
        event.id,
        event.entryId,
        event.radarEntryId,
        event.radarCandidateId,
        event.companyName,
        event.displayName,
        event.region
      ].filter(Boolean).join("|");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      events.push(event);
    }
  }
  return events;
}

function buildWeeklyFinancingRelationEvents(digest = {}) {
  return collectDigestEvents(digest).map((event) => {
    const region = String(event.region || "").trim().toUpperCase();
    const companyReference = resolveWeeklyCompanyReference(event);
    const requestedFundingEventRefType = String(event.fundingEventRefType || "").trim();
    const fundingEventRefType = requestedFundingEventRefType === "us_funding_event"
      ? requestedFundingEventRefType
      : "";
    const fundingEventRefId = fundingEventRefType
      ? String(event.fundingEventRefId || event.fundingEventId || "").trim()
      : "";
    return {
      eventId: String(event.id || "").trim(),
      companyName: String(event.companyName || event.displayName || "").trim(),
      ...companyReference,
      fundingEventRefType,
      fundingEventRefId,
      fundingRound: String(event.round || event.fundingRound || "").trim(),
      industryCategories: (Array.isArray(event.industryCategories)
        ? event.industryCategories
        : []).filter((category) => String(category?.taxonomyId || category?.categoryId || "").trim()),
      region,
      sourceUrls: Array.from(new Set([
        ...(Array.isArray(event.sourceUrls) ? event.sourceUrls : []),
        event.sourceUrl
      ].map((value) => String(value || "").trim()).filter(Boolean)))
    };
  }).filter((event) => event.companyRefId || event.fundingEventRefId);
}

async function addStoreCompanyLinks(links, report, store) {
  const [entries, usCompanies] = await Promise.all([
    readStoreRecords(store, "readCompanyEntryRefs"),
    readStoreRecords(store, "readUsCompanyDirectoryRecords")
  ]);
  for (const entry of entries) {
    if (entry?.type !== "公司") continue;
    const name = String(entry.title || entry.companyName || "").trim();
    if (!name || !report.includes(name)) continue;
    addCompanyLink(links, name, wikiEntryUrl(entry.id));
  }
  for (const company of usCompanies) {
    const name = String(company.title || company.nameEn || company.companyName || "").trim();
    const id = String(company.id || company.companyId || company.entryId || "").trim();
    if (!name || !id || !report.includes(name)) continue;
    addCompanyLink(links, name, usCompanyUrl(id));
  }
}

async function readStoreRecords(store, methodName) {
  const reader = store?.[methodName];
  if (typeof reader !== "function") return [];
  try {
    const records = await reader.call(store);
    return Array.isArray(records) ? records : [];
  } catch {
    return [];
  }
}

function companyUrlForEvent(event = {}) {
  return companyReferenceUrl(resolveWeeklyCompanyReference(event));
}

function wikiEntryUrl(entryId = "") {
  return `/?view=wiki&entry=${encodeURIComponent(entryId)}&type=${encodeURIComponent("公司")}`;
}

function usCompanyUrl(companyId = "") {
  return `/?view=us&usCompany=${encodeURIComponent(companyId)}`;
}

function addCompanyLink(links, name = "", url = "") {
  const label = String(name || "").trim();
  const href = String(url || "").trim();
  if (!label || !href || label.length < 2) return;
  const key = label.toLowerCase();
  if (!links.has(key)) links.set(key, { name: label, url: href });
}

function applyCompanyLinks(report = "", links = new Map()) {
  const candidates = Array.from(links.values())
    .filter((item) => item.name && item.url)
    .sort((a, b) => b.name.length - a.name.length || a.name.localeCompare(b.name));
  if (!candidates.length) return report;
  return String(report || "").split("\n").map((line) => linkLineCompanies(line, candidates)).join("\n");
}

function linkLineCompanies(line = "", candidates = []) {
  const protectedParts = [];
  let text = String(line || "").replace(/`[^`]*`|\[[^\]]+\]\([^)]+\)|https?:\/\/\S+/g, (match) => {
    const token = `@@WEEKLY_LINK_PROTECTED_${protectedParts.length}@@`;
    protectedParts.push(match);
    return token;
  });
  let linked = "";
  for (let index = 0; index < text.length;) {
    const match = findCompanyMatchAt(text, index, candidates);
    if (match) {
      linked += `[${match.name}](${match.url})`;
      index += match.name.length;
    } else {
      linked += text[index];
      index += 1;
    }
  }
  return linked.replace(/@@WEEKLY_LINK_PROTECTED_(\d+)@@/g, (_, index) => protectedParts[Number(index)] || "");
}

function findCompanyMatchAt(text = "", index = 0, candidates = []) {
  for (const candidate of candidates) {
    const name = candidate.name || "";
    if (!name || !text.startsWith(name, index)) continue;
    if (!hasValidCompanyNameBoundary(text, index, name)) continue;
    return candidate;
  }
  return null;
}

function hasValidCompanyNameBoundary(text = "", index = 0, name = "") {
  const startsLatin = /^[A-Za-z0-9]/.test(name);
  const endsLatin = /[A-Za-z0-9]$/.test(name);
  if (startsLatin && index > 0 && /[A-Za-z0-9]/.test(text[index - 1] || "")) return false;
  const next = text[index + name.length] || "";
  if (endsLatin && /[A-Za-z0-9]/.test(next)) return false;
  return true;
}

module.exports = {
  buildWeeklyFinancingRelationEvents,
  buildSummary,
  buildWeeklyFinancingBriefEntry,
  buildWeeklyFinancingBriefDraft,
  collectDigestEvents,
  countDigestEvents,
  linkWeeklyReportCompanies
};
