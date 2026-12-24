const { hostname } = require("./source-classifier.js");
const { linkCandidateToExistingCompany } = require("./candidate-workflow-state-service.js");
const { normalizeSourceUrl } = require("./source-correction-exclusion-service.js");
const { haveCompatibleCandidateNames } = require("./candidate-entity-identity-service.js");

function findUsCandidateExistingCompanyMatches(candidate = {}, entries = []) {
  const candidateDomain = normalizeDomain(candidate.website || candidate.domain || "");
  const candidateName = normalizeName(candidate.nameEn || candidate.companyName || "");
  const candidateSourceUrls = collectSourceUrls(candidate);
  const results = [];
  for (const entry of entries || []) {
    if (!entry || !["US公司", "公司"].includes(entry.type)) continue;
    const entryDomains = collectEntryDomains(entry);
    const entryNames = collectEntryNames(entry);
    const sharedSourceUrls = candidateSourceUrls.filter((url) => collectSourceUrls(entry).includes(url));
    const matchedSourceUrls = haveCompatibleCandidateNames(candidate, entry) ? sharedSourceUrls : [];
    const sourceUrlMatched = matchedSourceUrls.length > 0;
    const domainMatched = candidateDomain && entryDomains.includes(candidateDomain);
    const nameScore = bestNameScore(candidateName, entryNames);
    let score = 0;
    const reasons = [];
    if (sourceUrlMatched) {
      score = 1;
      reasons.push("融资来源 URL 已归属于该公司");
    } else if (domainMatched) {
      score += 0.92;
      reasons.push("官网 domain 精确匹配");
    }
    if (nameScore >= 0.9) {
      score += domainMatched ? 0.05 : 0.72;
      reasons.push("英文名/别名高度相似");
    } else if (nameScore >= 0.76) {
      score += domainMatched ? 0.03 : 0.45;
      reasons.push("英文名/别名相似");
    }
    if (!score) continue;
    results.push({
      entryId: entry.id || "",
      entryTitle: entry.title || "",
      score: Math.min(0.99, Number(score.toFixed(2))),
      reasons,
      sourceUrlMatched,
      matchedSourceUrls,
      domainMatched,
      nameScore: Number(nameScore.toFixed(2))
    });
  }
  return results.sort((a, b) => b.score - a.score).slice(0, 5);
}

function applyExistingCompanyMatch(candidate = {}, entries = [], config = {}) {
  const matches = findUsCandidateExistingCompanyMatches(candidate, entries);
  const threshold = Number(config.autoLinkMinConfidence || 0.9);
  const best = matches[0] || null;
  if (!best) {
    return {
      ...candidate,
      matchStatus: "no_match",
      matchCandidates: []
    };
  }
  const exactSourceMatches = matches.filter((match) => match.sourceUrlMatched);
  if (best.sourceUrlMatched && exactSourceMatches.length === 1) {
    return linkCandidateToExistingCompany(candidate, best, {
      matchBasis: "exact_source_url",
      skipEnrichment: candidate.enrichmentStatus !== "succeeded" && candidate.enrichmentStatus !== "completed"
    });
  }
  if (best.score >= threshold) {
    return {
      ...candidate,
      matchStatus: "linked_existing_candidate",
      linkedEntryId: best.entryId,
      linkedEntryTitle: best.entryTitle,
      matchConfidence: best.score,
      matchCandidates: matches
    };
  }
  return {
    ...candidate,
    matchStatus: "possible_duplicate",
    matchConfidence: best.score,
    matchCandidates: matches
  };
}

function applyExactSourceExistingCompanyMatch(candidate = {}, entries = [], options = {}) {
  const matches = findUsCandidateExistingCompanyMatches(candidate, entries).filter((match) => match.sourceUrlMatched);
  if (matches.length !== 1) return candidate;
  return linkCandidateToExistingCompany(candidate, matches[0], {
    now: options.now,
    matchBasis: "exact_source_url",
    skipEnrichment: true
  });
}

function collectSourceUrls(value = {}) {
  const items = [
    value.sourceUrl,
    ...(Array.isArray(value.sourceUrls) ? value.sourceUrls : []),
    ...(Array.isArray(value.sourceMaterials) ? value.sourceMaterials.map((item) => item?.url || item?.sourceUrl) : []),
    ...(Array.isArray(value.sourceExcerpts) ? value.sourceExcerpts.map((item) => item?.url || item?.sourceUrl) : []),
    ...(Array.isArray(value.sourceEvidence) ? value.sourceEvidence.map((item) => item?.url || item?.sourceUrl) : []),
    ...(Array.isArray(value.sources) ? value.sources.map((item) => item?.url || item?.sourceUrl) : [])
  ];
  return Array.from(new Set(items.map(normalizeSourceUrl).filter(Boolean)));
}

function collectEntryDomains(entry = {}) {
  const values = [
    entry.website,
    entry.homepage,
    entry.url,
    entry.sections?.官网,
    entry.sections?.官方网站,
    entry.sections?.公司官网,
    entry.companyIntroData?.basicInfo?.website,
    entry.companyIntroData?.basic?.website
  ];
  return Array.from(new Set(values.map(normalizeDomain).filter(Boolean)));
}

function collectEntryNames(entry = {}) {
  const aliases = Array.isArray(entry.aliases) ? entry.aliases : [];
  const englishAliases = Array.isArray(entry.englishAliases) ? entry.englishAliases : [];
  const introAliases = Array.isArray(entry.companyIntroData?.basicInfo?.aliases) ? entry.companyIntroData.basicInfo.aliases : [];
  return Array.from(new Set([
    entry.title,
    entry.name,
    entry.nameEn,
    entry.englishName,
    ...aliases,
    ...englishAliases,
    ...introAliases
  ].map(normalizeName).filter(Boolean)));
}

function normalizeDomain(value) {
  const host = hostname(String(value || "").match(/^https?:\/\//i) ? value : `https://${value}`);
  return host.replace(/^www\./, "");
}

function normalizeName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|corp|corporation|limited|company|co)\b\.?/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "")
    .trim();
}

function bestNameScore(candidateName, entryNames = []) {
  if (!candidateName) return 0;
  let best = 0;
  for (const entryName of entryNames) {
    if (!entryName) continue;
    if (candidateName === entryName) best = Math.max(best, 1);
    else if (candidateName.includes(entryName) || entryName.includes(candidateName)) {
      best = Math.max(best, Math.min(candidateName.length, entryName.length) / Math.max(candidateName.length, entryName.length));
    } else {
      best = Math.max(best, diceCoefficient(candidateName, entryName));
    }
  }
  return best;
}

function diceCoefficient(left, right) {
  if (left.length < 2 || right.length < 2) return left === right ? 1 : 0;
  const leftPairs = bigrams(left);
  const rightPairs = bigrams(right);
  let hits = 0;
  const counts = new Map();
  for (const pair of leftPairs) counts.set(pair, (counts.get(pair) || 0) + 1);
  for (const pair of rightPairs) {
    const count = counts.get(pair) || 0;
    if (!count) continue;
    hits += 1;
    counts.set(pair, count - 1);
  }
  return (2 * hits) / (leftPairs.length + rightPairs.length);
}

function bigrams(value) {
  const result = [];
  for (let index = 0; index < value.length - 1; index += 1) result.push(value.slice(index, index + 2));
  return result;
}

module.exports = {
  applyExactSourceExistingCompanyMatch,
  applyExistingCompanyMatch,
  collectSourceUrls,
  findUsCandidateExistingCompanyMatches,
  normalizeDomain,
  normalizeName
};
