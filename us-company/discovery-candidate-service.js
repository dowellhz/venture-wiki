const {
  candidateIdentityKey,
  extractCompanyNameFromFundingTitle,
  extractFundingAmount,
  extractFundingRound,
  extractInvestors,
  normalizeCompanyName,
  normalizeText
} = require("./candidate-utils.js");

function createDiscoveryCandidateService({ candidateNormalizer = null, id = defaultId } = {}) {
  async function buildCandidatesFromItems(items = [], source = {}, { config = {}, discoveredAt, discoveryRunId = "" } = {}) {
    const rows = items.map((item) => ({
      item,
      candidate: buildCandidateFromItem(item, source, { discoveredAt, discoveryRunId, id })
    }));
    const maxAiNormalizations = Math.max(0, Math.min(20, Number(config.discoveryAiNameNormalizationMaxCandidates || 6)));
    const aiEnabled = String(config.discoveryAiNameNormalizationEnabled ?? "1") !== "0";
    let aiCount = 0;
    const candidates = [];
    for (const row of rows) {
      let candidate = row.candidate;
      if (aiEnabled
        && candidateNormalizer
        && aiCount < maxAiNormalizations
        && shouldNormalizeDiscoveryCandidate(candidate, row.item, source)) {
        aiCount += 1;
        candidate = await normalizeDiscoveryCandidate(candidate, row.item, source, config);
      }
      if (source.id === "us-company-discovery-search" && isWeakDiscoveryCompanyName(candidate.nameEn || candidate.companyName)) continue;
      if (candidate.nameEn) candidates.push({ ...candidate, candidateKey: candidateIdentityKey(candidate) });
    }
    return candidates;
  }

  async function normalizeDiscoveryCandidate(candidate = {}, item = {}, source = {}, config = {}) {
    try {
      const result = await candidateNormalizer(candidate, [], {
        source: "us_company_discovery",
        discoveryItem: item,
        discoverySource: source
      });
      return applyDiscoveryCandidateNormalization(candidate, result, config);
    } catch (error) {
      return {
        ...candidate,
        discoveryAiNormalization: {
          attempted: true,
          applied: false,
          error: error?.message || String(error)
        }
      };
    }
  }

  return { buildCandidatesFromItems };
}

function buildCandidateFromItem(item, source, { discoveredAt, discoveryRunId = "", id }) {
  const sourceText = normalizeText([item.title, item.summary].filter(Boolean).join(". "));
  const nameEn = extractCompanyNameFromFundingTitle(item.title || "") || extractCompanyNameFromFundingTitle(sourceText);
  const fundingAmount = extractFundingAmount(sourceText);
  const fundingRound = extractFundingRound(sourceText);
  const investors = extractInvestors(sourceText);
  const discoveryEvidence = assessDiscoveryEvidence({
    nameEn,
    fundingAmount,
    fundingRound,
    investors,
    sourceUrl: item.link || "",
    sourceStrength: source.sourceStrength
  });
  const nonUsSignal = classifyNonUsLocationSignal({
    sourceTitle: item.title || "",
    sourceExcerpt: item.summary || ""
  });
  const weakDiscovery = discoveryEvidence.status === "weak";
  const baseConfidence = initialCandidateConfidence({ fundingAmount, fundingRound, investors, sourceStrength: source.sourceStrength });
  const confidence = weakDiscovery ? Math.min(0.62, baseConfidence) : baseConfidence;
  const candidate = {
    id: id("us_company_candidate"),
    nameEn,
    companyName: nameEn,
    status: weakDiscovery ? "discovered_weak" : "discovered",
    failureCategory: "",
    enrichmentError: "",
    autoPublishBlockedReason: "",
    sourceType: source.type === "wordpress-json" ? "funding_news" : "funding_news",
    sourceStrength: source.sourceStrength || "medium",
    sourceTier: source.sourceTier || sourceTierFromStrength(source.sourceStrength),
    discoverySourceId: source.id,
    discoverySourceLabel: source.label,
    discoveryEvidenceStatus: discoveryEvidence.status,
    discoveryEvidenceMissing: discoveryEvidence.missing,
    discoveryFacts: {
      nameEn,
      fundingAmount,
      fundingRound,
      investors,
      sourceUrl: item.link || "",
      sourceTitle: item.title || "",
      sourcePublishedAt: item.publishedAt || ""
    },
    discoveryEvidence: discoveryEvidence.evidence,
    nonUsSignalStrength: nonUsSignal.strength,
    nonUsSignals: nonUsSignal.signals,
    sourceUrl: item.link || "",
    sourceTitle: item.title || "",
    sourceExcerpt: item.summary || "",
    sourcePublishedAt: item.publishedAt || "",
    fundingDate: "",
    fundingRound,
    fundingAmount,
    investors,
    confidence,
    discoveredAt,
    firstSeenAt: discoveredAt,
    lastSeenAt: discoveredAt,
    lastSeenRunId: discoveryRunId,
    updatedAt: discoveredAt
  };
  return { ...candidate, candidateKey: candidateIdentityKey(candidate) };
}

function assessDiscoveryEvidence({ nameEn, fundingAmount, fundingRound, investors, sourceUrl, sourceStrength } = {}) {
  const evidence = [
    nameEn ? "company_name" : "",
    fundingAmount ? "funding_amount" : "",
    fundingRound ? "funding_round" : "",
    investors ? "investors" : "",
    sourceUrl ? "source_url" : ""
  ].filter(Boolean);
  const missing = [
    nameEn ? "" : "company_name",
    fundingAmount ? "" : "funding_amount",
    fundingRound ? "" : "funding_round",
    investors ? "" : "investors",
    sourceUrl ? "" : "source_url"
  ].filter(Boolean);
  const fundingFieldCount = [fundingAmount, fundingRound, investors].filter(Boolean).length;
  const status = sourceStrength === "strong" && fundingFieldCount >= 2 && sourceUrl
    ? "strong"
    : (fundingFieldCount >= 2 || (sourceStrength === "strong" && fundingFieldCount >= 1) ? "medium" : "weak");
  return { status, evidence, missing };
}

function classifyNonUsLocationSignal(candidate = {}) {
  const text = normalizeText([candidate.sourceTitle, candidate.sourceExcerpt, candidate.summary, candidate.sourceSummary].filter(Boolean).join(" "));
  if (!text) return { strength: "", signals: [] };
  const strongPatterns = [
    /\b(Israeli|Chinese|Singaporean|Indian|Canadian|Australian|French|German|Spanish|British|UK|European)\s+(?:startup|company|firm|developer|platform)\b/i,
    /\b(?:startup|company|firm|developer|platform)\s+(?:based|headquartered|founded)\s+in\s+(Israel|Tel Aviv|China|Beijing|Shanghai|Shenzhen|London|United Kingdom|UK|Berlin|Germany|Paris|France|Europe|Barcelona|Spain|Singapore|India|Bengaluru|Toronto|Canada|Australia|New Zealand)\b/i,
    /\b(?:based|headquartered|founded)\s+in\s+(Israel|Tel Aviv|China|Beijing|Shanghai|Shenzhen|London|United Kingdom|UK|Berlin|Germany|Paris|France|Europe|Barcelona|Spain|Singapore|India|Bengaluru|Toronto|Canada|Australia|New Zealand)\b/i,
    /\b(?:raised|raises?|funding|financing|Series\s+[A-J]|seed)\b[^.]{0,120}\bin\s+Europe\b/i
  ];
  const weakPattern = /\b(Israel|Tel Aviv|China|Beijing|Shanghai|Shenzhen|London|United Kingdom|UK|Berlin|Germany|Paris|France|Europe|European|Barcelona|Spain|Singapore|India|Bengaluru|Toronto|Canada|Australia|New Zealand)\b/i;
  const strongSignals = strongPatterns.map((pattern) => text.match(pattern)?.[0]).filter(Boolean);
  if (strongSignals.length) return { strength: "strong", signals: Array.from(new Set(strongSignals)).slice(0, 4) };
  const weakSignals = [...text.matchAll(new RegExp(weakPattern.source, "ig"))].map((match) => match[0]);
  if (weakSignals.length) return { strength: "weak", signals: Array.from(new Set(weakSignals)).slice(0, 4) };
  return { strength: "", signals: [] };
}

function hasNonUsLocationSignal(candidate = {}) {
  return Boolean(classifyNonUsLocationSignal(candidate).strength);
}

function shouldNormalizeDiscoveryCandidate(candidate = {}, item = {}, source = {}) {
  const name = normalizeText(candidate.nameEn || candidate.companyName);
  const title = normalizeText(item.title || candidate.sourceTitle);
  if (!name) return Boolean(title || candidate.sourceExcerpt);
  if (source.id === "us-company-discovery-search") return true;
  if (/^https?:\/\//i.test(title) || /^www\./i.test(title)) return true;
  if (name.split(/\s+/).length > 5) return true;
  if (/^(largest|how|inside|startup|company|software testing startup|ai startup|funding|series|seed|the)$/i.test(name)) return true;
  if (/\b(raises?|raised|funding|financing|series\s+[a-j]|seed round|led by)\b/i.test(name)) return true;
  return false;
}

function isWeakDiscoveryCompanyName(value = "") {
  const text = normalizeCompanyName(value).toLowerCase();
  if (!text) return true;
  if (/^(private|public|exclusive|startup|company|application|applications|funding|financing|round|series|seed|news|report|market|ai|the|this|new)$/.test(text)) return true;
  if (/^(private|public|startup|company|application|funding|financing)\s+(ai|inc|llc|labs|software|systems)?$/i.test(text)) return true;
  return false;
}

function applyDiscoveryCandidateNormalization(candidate = {}, result = {}, config = {}) {
  if (!result || typeof result !== "object") {
    return {
      ...candidate,
      discoveryAiNormalization: { attempted: true, applied: false }
    };
  }
  const minConfidence = Number(config.discoveryAiNameMinConfidence || 0.72);
  const nextName = normalizeCompanyName(result.nameEn || result.companyName || "");
  const canUseName = nextName
    && result.isUsCompany !== false
    && Number(result.confidence || 0) >= minConfidence;
  const patch = {};
  if (canUseName && nextName !== candidate.nameEn) {
    patch.nameEn = nextName;
    patch.companyName = nextName;
    patch.discoveryFacts = {
      ...(candidate.discoveryFacts || {}),
      nameEn: nextName
    };
  }
  for (const field of ["fundingAmount", "fundingRound", "investors"]) {
    if (!candidate[field] && result[field]) {
      patch[field] = normalizeText(result[field]);
      patch.discoveryFacts = {
        ...(patch.discoveryFacts || candidate.discoveryFacts || {}),
        [field]: normalizeText(result[field])
      };
    }
  }
  return {
    ...candidate,
    ...patch,
    discoveryAiNormalization: {
      attempted: true,
      applied: Boolean(Object.keys(patch).length),
      nameEn: nextName,
      confidence: Number(result.confidence || 0),
      verificationIssues: Array.isArray(result.verificationIssues) ? result.verificationIssues : []
    }
  };
}

function initialCandidateConfidence({ fundingAmount, fundingRound, investors, sourceStrength }) {
  let score = sourceStrength === "strong" ? 0.58 : 0.48;
  if (fundingAmount) score += 0.14;
  if (fundingRound) score += 0.12;
  if (investors) score += 0.10;
  return Math.min(0.84, Number(score.toFixed(2)));
}

function sourceTierFromStrength(sourceStrength = "") {
  if (sourceStrength === "strong") return "tier1";
  if (sourceStrength === "weak") return "tier3";
  return "tier2";
}

function defaultId(prefix = "id") {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = {
  assessDiscoveryEvidence,
  buildCandidateFromItem,
  classifyNonUsLocationSignal,
  createDiscoveryCandidateService,
  hasNonUsLocationSignal,
  isWeakDiscoveryCompanyName,
  sourceTierFromStrength
};
