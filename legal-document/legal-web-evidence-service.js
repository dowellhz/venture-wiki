"use strict";

const { createLegalRequirementGapService } = require("./legal-requirement-gap-service.js");
const { createEvidenceBundleArtifact } = require("../research/evidence-bundle.js");

const AUTHORITY_DOMAINS = [
  "ecfr.gov",
  "federalregister.gov",
  "treasury.gov",
  "justice.gov",
  "sec.gov",
  "ofac.treasury.gov",
  "gov.cn",
  "npc.gov.cn",
  "court.gov.cn",
  "samr.gov.cn",
  "pbc.gov.cn",
  "csrc.gov.cn",
  "cac.gov.cn",
  "miit.gov.cn",
  "moj.gov.cn"
];

function createLegalWebEvidenceService({
  crawlerService = null,
  requirementGapService = createLegalRequirementGapService(),
  now = () => new Date().toISOString()
} = {}) {
  async function collect({ question = "", hits = [], files = [], context = {} } = {}) {
    const gap = requirementGapService.analyze({ question, hits, files });
    const trace = {
      webRequirementIssue: gap.issue,
      webRequirementMissingCount: gap.missing.length,
      webRequirementMissing: gap.missing.map((item) => item.key),
      webFactualSubjects: gap.factualSubjects || [],
      webQueryCount: gap.queries.length,
      webSearchCheckedAt: now()
    };
    if (!gap.queries.length) {
      return attachEvidenceBundle({ hits: [], trace: { ...trace, webSearchStatus: "no_gap" }, gap }, question);
    }
    if (!crawlerService?.fetchConfiguredSearchInfo) {
      return attachEvidenceBundle({ hits: [], trace: { ...trace, webSearchStatus: "unavailable" }, gap }, question);
    }
    try {
      const result = await crawlerService.fetchConfiguredSearchInfo(gap.issue, gap.queries, {
        ...context,
        queryLimit: Math.min(gap.queries.length, 4),
        maxCandidatePages: 8,
        maxHydratedPages: 4,
        targetUsablePages: 3,
        minParsedTextLength: 120
      });
      const pages = (result.pages || []).filter((page) => isUsableWebEvidencePage(page, gap)).slice(0, 4);
      return attachEvidenceBundle({
        hits: pages.map(pageToWebHit),
        trace: {
          ...trace,
          webSearchStatus: pages.length ? "searched" : "no_authoritative_sources",
          webProviderLabels: result.providers || [],
          webPageCount: result.pages?.length || 0,
          webAuthoritativePageCount: pages.filter(isAuthoritativePage).length,
          webTrustedPageCount: pages.length,
          webQueries: gap.queries.map((item) => ({ key: item.key, query: item.query }))
        },
        gap,
        pages
      }, question);
    } catch (error) {
      return attachEvidenceBundle({
        hits: [],
        trace: {
          ...trace,
          webSearchStatus: "failed",
          webSearchError: error.message || String(error)
        },
        gap
      }, question);
    }
  }

  function attachEvidenceBundle(result, question) {
    const pages = Array.isArray(result.pages) ? result.pages : [];
    const status = result.trace.webSearchStatus;
    const gaps = status === "searched" || status === "no_gap"
      ? []
      : [result.trace.webSearchError || gapDescription(result.gap) || "法律外部证据不足"];
    const evidenceArtifact = createEvidenceBundleArtifact({
      inputRevision: stableHash(JSON.stringify({ question, queries: result.gap?.queries || [] })),
      collectedAt: result.trace.webSearchCheckedAt,
      subject: { kind: "legal-question", name: question || result.gap?.issue || "legal-question" },
      provenance: {
        producer: "legal-knowledge",
        strategy: "legal-authority-search",
        providers: ["configured-search"],
        designVersion: "legal-web-evidence-v1"
      },
      sources: pages,
      completeness: {
        status: status === "no_gap" ? "not-needed" : (pages.length ? "collected" : "partial"),
        gaps
      },
      budget: { searchCalls: result.gap?.queries?.length || 0 }
    });
    return {
      ...result,
      evidenceBundle: evidenceArtifact.bundle,
      evidenceArtifactRef: evidenceArtifact.artifactRef
    };
  }

  return { collect };
}

function gapDescription(gap = {}) {
  return (gap.missing || []).map((item) => item.reason || item.label || item.key).filter(Boolean).join("；");
}

function pageToWebHit(page = {}, index = 0) {
  const text = String(page.rawText || page.searchSummary || page.searchSnippet || page.title || "").trim();
  return {
    id: `web_${index + 1}_${stableHash(page.url || page.title || text)}`,
    sourceType: "web",
    url: page.url || "",
    title: page.title || page.url || "互联网补充来源",
    sectionTitle: page.section || page.intent || "",
    text: text.slice(0, 3000),
    quote: quoteFromText(text || page.title || page.url || ""),
    query: page.query || ""
  };
}

function isAuthoritativePage(page = {}) {
  const url = String(page.url || "");
  if (!url) return false;
  let hostname = "";
  try {
    hostname = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return false;
  }
  return AUTHORITY_DOMAINS.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
}

function isUsableWebEvidencePage(page = {}, gap = {}) {
  return isAuthoritativePage(page) || isTrustedFactualPage(page, gap.factualSubjects || []);
}

function isTrustedFactualPage(page = {}, subjects = []) {
  if (!subjects.length) return false;
  const url = String(page.url || "");
  if (!url) return false;
  let hostname = "";
  try {
    hostname = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return false;
  }
  if (isLowTrustHost(hostname)) return false;
  const haystack = normalizeFactText([
    page.url,
    page.title,
    page.rawText,
    page.searchSummary,
    page.searchSnippet
  ].filter(Boolean).join(" "));
  return subjects.some((subject) => {
    const normalized = normalizeFactText(subject);
    return normalized.length >= 2 && haystack.includes(normalized);
  });
}

function isLowTrustHost(hostname = "") {
  return [
    "example.com",
    "medium.com",
    "reddit.com",
    "x.com",
    "twitter.com",
    "facebook.com",
    "linkedin.com"
  ].some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
}

function normalizeFactText(value = "") {
  return String(value || "")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[，。；、,.!?！？;:："'“”‘’（）()【】\[\]<>《》]/g, "");
}

function quoteFromText(text = "") {
  const compact = String(text || "").replace(/\s+/g, " ").trim();
  return compact.length > 220 ? `${compact.slice(0, 217)}...` : compact;
}

function stableHash(value = "") {
  let hash = 0;
  for (const char of String(value || "")) hash = ((hash << 5) - hash + char.charCodeAt(0)) | 0;
  return Math.abs(hash).toString(36);
}

module.exports = {
  AUTHORITY_DOMAINS,
  createLegalWebEvidenceService,
  isAuthoritativePage,
  isTrustedFactualPage
};
