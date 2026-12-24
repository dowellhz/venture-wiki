const { extractCompanyNameFromFundingTitle, normalizeText } = require("./candidate-utils.js");
const { buildFinancingRoundSupplementQueries } = require("../shared-company/financing-round-supplement.js");
const {
  buildUsCompanySearchIdentityContext,
  collectFounderNames,
  hostnameFromUrl
} = require("./search-identity-context.js");

const US_COMPANY_SEARCH_STRATEGY_VERSION = "us-bing-en-v19";

function buildUsCompanyEnrichmentQueries(candidate = {}) {
  const name = resolveSearchCompanyName(candidate);
  if (!name) return [];
  const quoted = `"${name.replace(/"/g, "")}"`;
  const sourceHost = hostnameFromUrl(candidate.sourceUrl || "");
  const identity = buildUsCompanySearchIdentityContext({ ...candidate, nameEn: name });
  const companyHost = identity.companyHost;
  const businessQualifier = identity.descriptorQualifier || identity.domainQualifier;
  const entityQualifier = identity.descriptorQualifier || identity.founderQualifier || identity.domainQualifier;
  const guardTerms = buildGuardTerms(name);
  const conciseFundingTerms = buildConciseFundingTerms(candidate);
  const historyHeavy = hasLaterStageRound(candidate.fundingRound);
  const founderProfileQuery = buildFounderProfileQueries(quoted, candidate, guardTerms)[0];
  const fundingQueries = historyHeavy
    ? buildRoundSupplementQueries(name, candidate, guardTerms).slice(0, 2)
    : [{ key: "company_funding_basic", section: "funding_event", query: [quoted, conciseFundingTerms, guardTerms].filter(Boolean).join(" ") }];
  const excludeSourceHost = sourceHost && sourceHost !== companyHost ? `-site:${sourceHost}` : "";
  const queries = [
    {
      key: "company_name",
      section: "company_profile",
      query: [quoted, entityQualifier, "startup company official website"].filter(Boolean).join(" ")
    },
    {
      key: "company_profile",
      section: "company_profile",
      query: [quoted, companyHost ? "" : entityQualifier, "about company mission", companyHost ? `site:${companyHost}` : "official", guardTerms].filter(Boolean).join(" ")
    },
    {
      key: "products_business",
      section: "product_services",
      query: [quoted, identity.descriptorQualifier, "products platform services business model pricing", companyHost ? `site:${companyHost}` : "", guardTerms].filter(Boolean).join(" ")
    },
    {
      key: "operating_progress",
      section: "operating_progress",
      query: [quoted, businessQualifier, "customers adoption revenue growth milestones", guardTerms].filter(Boolean).join(" ")
    },
    { key: "leadership", section: "leadership", query: [quoted, identity.founderQualifier, "CEO founder co-founder leadership team", guardTerms].filter(Boolean).join(" ") },
    founderProfileQuery,
    ...fundingQueries,
    { key: "funding_history_overview", section: "financing_history", query: [quoted, identity.domainQualifier || identity.founderQualifier, "funding history financing rounds raised valuation investors venture capital", guardTerms].filter(Boolean).join(" ") },
    { key: "official_funding_release", section: "press_release", query: [quoted, conciseFundingTerms, "\"press release\" investors", companyHost ? `site:${companyHost}` : "", guardTerms].filter(Boolean).join(" ") },
    { key: "independent_news", section: "funding_news", query: [quoted, identity.domainQualifier, conciseFundingTerms, "funding news", excludeSourceHost, guardTerms].filter(Boolean).join(" ") },
    historyHeavy ? null : {
      key: "news_crosscheck",
      section: "funding_news",
      query: [quoted, conciseFundingTerms, "(site:techcrunch.com OR site:news.crunchbase.com OR site:venturebeat.com)", guardTerms].filter(Boolean).join(" ")
    },
    { key: "risk_competition", section: "risks", query: [quoted, businessQualifier, "competition challenges risks lawsuit regulation", guardTerms].filter(Boolean).join(" ") }
  ].filter(Boolean);
  return dedupeQueries(queries).slice(0, 12);
}

function buildFounderProfileQueries(quoted = "", candidate = {}, guardTerms = "") {
  const founders = collectFounderNames(candidate).slice(0, 8);
  if (founders.length) {
    return [{
      key: "founder_profiles_named",
      section: "leadership",
      query: [quoted, founders.map((name) => `"${name}"`).join(" "), founderBackgroundTerms(), guardTerms].filter(Boolean).join(" ")
    }];
  }
  return [{
    key: "founder_profiles_general",
    section: "leadership",
    query: [quoted, "founders background previous company profile interview", guardTerms].filter(Boolean).join(" ")
  }];
}

function founderBackgroundTerms() {
  return "founder background biography profile previous company university professor researcher academic robotics AI lab";
}

function buildConciseFundingTerms(candidate = {}) {
  const explicit = [
    candidate.fundingAmount,
    candidate.fundingRound
  ].filter(Boolean).join(" ");
  return explicit || "funding raised valuation investors";
}

function buildRoundSupplementQueries(name = "", candidate = {}, guardTerms = "") {
  const text = [
    candidate.fundingRound,
    candidate.fundingAmount,
    candidate.investors,
    candidate.sourceTitle,
    candidate.sourceExcerpt,
    candidate.sourceSummary,
    ...(Array.isArray(candidate.fundingEvents) ? candidate.fundingEvents.map((event) => [
      event.date,
      event.round,
      event.amount,
      event.investors,
      event.valuation
    ].filter(Boolean).join(" ")) : [])
  ].filter(Boolean).join("\n");
  const includeGeneralQueries = hasLaterStageRound(candidate.fundingRound)
    || !candidate.fundingRound
    || !candidate.fundingAmount
    || !Array.isArray(candidate.fundingEvents)
    || !candidate.fundingEvents.length;
  const prioritized = prioritizeRoundSupplementQueries(buildFinancingRoundSupplementQueries(name, text, {
    includeGeneralQueries,
    searchCompanyName: name,
    maxGeneralQueries: hasLaterStageRound(candidate.fundingRound) ? 1 : 2
  }), candidate);
  return limitRoundSupplementQueries(prioritized, candidate, name).map((item, index) => ({
    key: `round_supplement_${item.key || index + 1}`,
    section: "financing_history",
    query: [item.query, guardTerms].filter(Boolean).join(" ")
  }));
}

function limitRoundSupplementQueries(queries = [], candidate = {}, name = "") {
  if (!hasLaterStageRound(candidate.fundingRound)) return queries;
  const selected = queries.filter((item) => roundSupplementPriority(item, normalizeRoundKey(candidate.fundingRound || "")) <= 1).slice(0, 2);
  selected.push({
    key: "early_rounds_history",
    query: `${name} seed Series A Series B Series C funding history raised investors valuation`
  });
  return selected;
}

function prioritizeRoundSupplementQueries(queries = [], candidate = {}) {
  const current = normalizeRoundKey(candidate.fundingRound || "");
  if (!current) return queries;
  return queries.slice().sort((a, b) => {
    const aRank = roundSupplementPriority(a, current);
    const bRank = roundSupplementPriority(b, current);
    if (aRank !== bRank) return aRank - bRank;
    return 0;
  });
}

function roundSupplementPriority(item = {}, current = "") {
  const key = String(item.key || item.query || "");
  const round = normalizeRoundKey(key);
  if (round && round === current) return 0;
  const currentIndex = ROUND_KEY_ORDER.indexOf(current);
  const roundIndex = ROUND_KEY_ORDER.indexOf(round);
  if (currentIndex >= 0 && roundIndex >= 0 && roundIndex === currentIndex - 1) return 1;
  if (/融资概览|financing history|funding rounds/i.test(key)) return 2;
  return 3;
}

const ROUND_KEY_ORDER = ["angel", "pre-a", "a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];

function hasLaterStageRound(value = "") {
  const key = normalizeRoundKey(value);
  return ROUND_KEY_ORDER.indexOf(key) >= ROUND_KEY_ORDER.indexOf("c");
}

function normalizeRoundKey(value = "") {
  const text = String(value || "").toLowerCase();
  if (/series\s*h|\bh轮|h轮/.test(text)) return "h";
  if (/series\s*g|\bg轮|g轮/.test(text)) return "g";
  if (/series\s*f|\bf轮|f轮/.test(text)) return "f";
  if (/series\s*e|\be轮|e轮/.test(text)) return "e";
  if (/series\s*d|\bd轮|d轮/.test(text)) return "d";
  if (/series\s*c|\bc轮|c轮/.test(text)) return "c";
  if (/series\s*b|\bb轮|b轮/.test(text)) return "b";
  if (/pre[-\s]?a|pre[-\s]?series\s*a|pre series a|pre-a轮|pre-a轮补搜/.test(text)) return "pre-a";
  if (/series\s*a|\ba轮|a轮/.test(text)) return "a";
  if (/angel|天使/.test(text)) return "angel";
  if (/seed|种子/.test(text)) return "seed";
  return "";
}

function resolveSearchCompanyName(candidate = {}) {
  const extracted = extractCompanyNameFromFundingTitle([
    candidate.sourceExcerpt,
    candidate.sourceSummary,
    candidate.sourceTitle
  ].filter(Boolean).join(". "));
  const current = normalizeText(candidate.nameEn || candidate.companyName || "");
  if (!current) return extracted;
  if (isWeakSearchName(current)) return extracted || "";
  if (/^(?:.+\s+)?(?:revealed|announced|said|reported)\b/i.test(current) && extracted) return extracted;
  return current;
}

function isWeakSearchName(value) {
  return /^(robotaxis|general|sector|scaled|sail|ai|a new|this new startup|startup)$/i.test(normalizeText(value));
}

function buildGuardTerms(name = "") {
  if (/\bomen\b/i.test(name)) return "-hp -gaming -site:hp.com -site:omen.com -site:hyperx.com";
  return "";
}

function dedupeQueries(queries = []) {
  const seen = new Set();
  return queries.filter((item) => {
    const key = String(item.query || "").toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports = { buildUsCompanyEnrichmentQueries, resolveSearchCompanyName, US_COMPANY_SEARCH_STRATEGY_VERSION };
