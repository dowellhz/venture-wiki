function createEnrichmentEvidenceService({
  classifyUsCompanySource,
  hasCompanyDefinition,
  inferWebsite,
  isNewsHeadlineLike,
  normalizeText,
  normalizeUrlForCompare,
  sourceStrengthRank
} = {}) {
  function buildEvidence(candidate, pages = [], extractedAt, aiPatch = null) {
    const evidence = [];
    for (const page of pages) {
      const classification = overrideClassificationWithAiStrength(classifyUsCompanySource(page), page, aiPatch);
      if (classification.blocked) {
        addEvidence(evidence, {
          field: "source",
          value: page.url || page.title || "",
          sourceUrl: page.url || "",
          sourceType: classification.sourceType,
          sourceStrength: classification.sourceStrength,
          extractedAt,
          confidence: "low",
          blocked: true
        });
        continue;
      }
      const sourceUrl = page.url || "";
      const text = normalizeText([page.title, page.searchSummary, page.searchSnippet, page.rawText].filter(Boolean).join(". "));
      if (!sourceUrl && !text) continue;
      addEvidence(evidence, {
        field: "source",
        value: sourceUrl || page.title || "",
        sourceUrl,
        sourceType: classification.sourceType,
        sourceStrength: classification.sourceStrength,
        extractedAt,
        confidence: classification.sourceStrength === "strong" ? "high" : "medium"
      });
      const website = inferWebsite(candidate, page);
      if (website) addEvidence(evidence, evidenceItem("website", website, page, classification, extractedAt, "medium"));
      const oneLinerEn = inferOneLiner(text);
      if (oneLinerEn) addEvidence(evidence, evidenceItem("oneLinerEn", oneLinerEn, page, classification, extractedAt, "medium"));
      const headquartersText = inferHeadquarters(text);
      if (headquartersText) addEvidence(evidence, evidenceItem("headquartersText", headquartersText, page, classification, extractedAt, "medium"));
      const founders = inferFounders(text);
      if (founders.length) addEvidence(evidence, evidenceItem("founders", founders, page, classification, extractedAt, "medium"));
    }
    addAiPositioningEvidence(evidence, pages, aiPatch, extractedAt);
    addAiFundingEvidence(evidence, pages, aiPatch, extractedAt);
    addAiShareholderEvidence(evidence, pages, aiPatch, extractedAt);
    return evidence;
  }

  function buildFieldConfidence(candidate = {}, evidence = []) {
    const fields = [
      ["website", "官网"],
      ["oneLinerEn", "英文定位"],
      ["businessPositioning", "公司定位"],
      ["headquartersText", "总部"],
      ["founders", "创始人"],
      ["fundingAmount", "融资金额"],
      ["fundingRound", "融资轮次"],
      ["investors", "投资方"],
      ["shareholders", "股东"]
    ];
    return fields
      .map(([field, label]) => {
        const value = candidate[field];
        const fieldEvidence = evidence.filter((item) => item.field === field);
        if (!hasValue(value) && !fieldEvidence.length) return null;
        const best = bestEvidence(fieldEvidence);
        return {
          field,
          label,
          value: hasValue(value) ? value : best?.value,
          confidence: fieldConfidenceLabel(fieldEvidence),
          evidenceCount: fieldEvidence.length,
          sourceStrength: best?.sourceStrength || "",
          sourceUrl: best?.sourceUrl || "",
          sourceType: best?.sourceType || "",
          updatedAt: best?.extractedAt || ""
        };
      })
      .filter(Boolean);
  }

  function addAiPositioningEvidence(evidence = [], pages = [], aiPatch = null, extractedAt = "") {
    const assessment = aiPatch?.positioningAssessment;
    if (!assessment || assessment.kind !== "business_definition") return;
    const expectedUrls = new Set((Array.isArray(assessment.evidenceUrls) ? assessment.evidenceUrls : [])
      .map(normalizeUrlForCompare)
      .filter(Boolean));
    if (!expectedUrls.size) return;
    const value = aiPatch.oneLinerEn || aiPatch.oneLinerZh || aiPatch.descriptionZh || "";
    if (!value) return;
    for (const page of pages) {
      if (!expectedUrls.has(normalizeUrlForCompare(page?.url || ""))) continue;
      const classification = overrideClassificationWithAiStrength(classifyUsCompanySource(page), page, aiPatch);
      if (classification.blocked) continue;
      addEvidence(evidence, evidenceItem(
        "businessPositioning",
        value,
        page,
        classification,
        extractedAt,
        assessment.confidence >= 0.85 ? "high" : "medium"
      ));
    }
  }

  function mergeEvidencePatch(candidate = {}, evidence = []) {
    const patch = {};
    const fields = ["website", "oneLinerEn", "headquartersText", "founders", "fundingAmount", "fundingRound", "investors", "shareholders"];
    for (const field of fields) {
      if (hasValue(candidate[field])) continue;
      const best = bestEvidence(evidence.filter((item) => item.field === field));
      if (best) patch[field] = best.value;
    }
    const existingConfidence = Number(candidate.confidence || 0);
    const usableEvidence = evidence.filter((item) => !item.blocked);
    const publishableEvidence = usableEvidence.filter(isPublishableSourceEvidence);
    const strongSources = new Set(publishableEvidence.filter((item) => item.sourceStrength === "strong").map((item) => item.sourceUrl).filter(Boolean)).size;
    const publishableEvidenceSources = new Set(publishableEvidence.map((item) => item.sourceUrl).filter(Boolean)).size;
    const sourceCount = publishableEvidenceSources;
    const strongSourceCount = strongSources;
    let score = Math.max(existingConfidence, 0.45);
    if (sourceCount >= 2) score += 0.08;
    if (strongSourceCount >= 1) score += 0.10;
    if (patch.oneLinerEn || candidate.oneLinerEn) score += 0.06;
    if ((patch.fundingAmount || candidate.fundingAmount) && (patch.fundingRound || candidate.fundingRound || patch.investors || candidate.investors)) score += 0.08;
    patch.confidence = Math.min(0.9, Number(score.toFixed(2)));
    patch.enrichmentSummary = {
      sourceCount,
      strongSources: strongSourceCount,
      publishableEvidenceSources,
      evidenceCount: evidence.length
    };
    return patch;
  }

  function addAiFundingEvidence(evidence = [], pages = [], aiPatch = null, extractedAt = "") {
    if (!aiPatch || typeof aiPatch !== "object" || aiPatch.aiNormalizationError) return;
    const sourcePage = selectAiFundingSourcePage(pages, aiPatch);
    if (!sourcePage) return;
    const classification = classifyUsCompanySource(sourcePage);
    const fields = [
      ["fundingAmount", aiPatch.fundingAmount],
      ["fundingRound", aiPatch.fundingRound],
      ["investors", aiPatch.investors],
      ["cumulativeFundingAmount", aiPatch.cumulativeFundingAmount]
    ];
    for (const [field, value] of fields) {
      if (hasValue(value)) addEvidence(evidence, evidenceItem(field, value, sourcePage, classification, extractedAt, "medium"));
    }
  }

  function addAiShareholderEvidence(evidence = [], pages = [], aiPatch = null, extractedAt = "") {
    if (!aiPatch || typeof aiPatch !== "object" || aiPatch.aiNormalizationError) return;
    if (!hasValue(aiPatch.shareholders)) return;
    const sourcePage = selectAiShareholderSourcePage(pages, aiPatch);
    if (!sourcePage) return;
    const classification = classifyUsCompanySource(sourcePage);
    addEvidence(evidence, evidenceItem("shareholders", normalizeShareholders(aiPatch.shareholders), sourcePage, classification, extractedAt, "medium"));
  }

  function selectAiShareholderSourcePage(pages = [], aiPatch = null) {
    const preferred = preferredAiSourceUrls(aiPatch);
    const candidates = preferred.length
      ? pages.filter((page) => preferred.includes(normalizeUrlForCompare(page.url || "")))
      : pages;
    return candidates.find(pageHasShareholderEvidence) || null;
  }

  function selectAiFundingSourcePage(pages = [], aiPatch = null) {
    const preferred = preferredAiSourceUrls(aiPatch);
    if (preferred.length) {
      const matched = pages.find((page) => preferred.includes(normalizeUrlForCompare(page.url || "")));
      if (matched) return matched;
    }
    return pages.find((page) => page.url && classifyUsCompanySource(page).sourceType === "funding_news")
      || pages.find((page) => page.url && classifyUsCompanySource(page).sourceType === "press_release")
      || pages.find((page) => page.url);
  }

  function preferredAiSourceUrls(aiPatch = null) {
    return [
      ...(Array.isArray(aiPatch?.strongSourceUrls) ? aiPatch.strongSourceUrls : []),
      ...(Array.isArray(aiPatch?.relevantSourceUrls) ? aiPatch.relevantSourceUrls : [])
    ].map(normalizeUrlForCompare).filter(Boolean);
  }

  function overrideClassificationWithAiStrength(classification = {}, page = {}, aiPatch = null) {
    if (!aiPatch || !Array.isArray(aiPatch.strongSourceUrls)) return classification;
    const pageUrl = normalizeUrlForCompare(page.url || "");
    const strong = new Set(aiPatch.strongSourceUrls.map(normalizeUrlForCompare).filter(Boolean));
    if (!pageUrl || !strong.has(pageUrl) || classification.blocked) return classification;
    if (!canAiPromoteSourceStrength(classification)) return classification;
    return { ...classification, sourceStrength: "strong" };
  }

  function inferOneLiner(text) {
    const sentence = normalizeText(text).split(/(?<=[.!?])\s+/).find((line) => {
      const value = line.trim();
      return value.length >= 30
        && value.length <= 220
        && hasCompanyDefinition(value, "en")
        && !(isNewsHeadlineLike(value) && !hasCompanyDefinition(value, "en"));
    });
    return sentence || "";
  }

  function inferHeadquarters(text) {
    const match = normalizeText(text).match(/\b(?:based in|headquartered in|headquarters in)\s+([A-Z][A-Za-z .-]+,\s+[A-Z]{2}|[A-Z][A-Za-z .-]+)(?:\.|,|;|$)/);
    return match?.[1]?.trim() || "";
  }

  function inferFounders(text) {
    const value = normalizeText(text);
    const match = value.match(/\b(?:founded by|co-founded by|founders? are)\s+(.{3,120}?)(?:\.|;|$)/i);
    if (!match?.[1]) return [];
    return match[1]
      .split(/\s+(?:and|&)\s+|,\s*/)
      .map((item) => item.replace(/\b(co-founder|founder|CEO|CTO)\b/ig, "").trim())
      .filter((item) => /^[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3}$/.test(item))
      .slice(0, 6);
  }

  function bestEvidence(items = []) {
    return items.slice().sort((a, b) => {
      const strength = sourceStrengthRank(b.sourceStrength) - sourceStrengthRank(a.sourceStrength);
      if (strength) return strength;
      return String(b.extractedAt || "").localeCompare(String(a.extractedAt || ""));
    })[0] || null;
  }

  return { buildEvidence, buildFieldConfidence, mergeEvidencePatch, pageHasShareholderEvidence };
}

function evidenceItem(field, value, page, classification, extractedAt, confidence = "medium") {
  return {
    field,
    value,
    sourceUrl: page.url || "",
    sourceTitle: page.title || "",
    sourceType: classification.sourceType,
    sourceStrength: classification.sourceStrength,
    extractedAt,
    confidence
  };
}

function addEvidence(evidence, item) {
  if (!item.value || (Array.isArray(item.value) && !item.value.length)) return;
  const key = `${item.field}:${JSON.stringify(item.value)}:${item.sourceUrl}`;
  if (evidence.some((old) => `${old.field}:${JSON.stringify(old.value)}:${old.sourceUrl}` === key)) return;
  evidence.push(item);
}

function pageHasShareholderEvidence(page = {}) {
  const text = [page.title, page.searchSummary, page.searchSnippet, page.rawText].filter(Boolean).join(" ");
  return /\b(shareholders?|stockholders?|ownership|stake|owns|owned by|cap table|equity holders?)\b/i.test(text)
    || /股东|持股|股权结构|权益持有人/.test(text);
}

function canAiPromoteSourceStrength(classification = {}) {
  return [
    "official_site",
    "funding_news",
    "external_article",
    "press_release",
    "company_blog",
    "accelerator_profile",
    "product_page"
  ].includes(classification.sourceType || "");
}

function isPublishableSourceEvidence(item = {}) {
  if (item.field !== "source") return false;
  return ["official_site", "funding_news", "external_article", "press_release", "company_blog", "accelerator_profile", "product_page"].includes(item.sourceType || "");
}

function hasValue(value) {
  if (Array.isArray(value)) return value.length > 0;
  return String(value || "").trim().length > 0;
}

function normalizeShareholders(value) {
  const array = Array.isArray(value) ? value : String(value || "").split(/[,;、，]/);
  const seen = new Set();
  const cleaned = [];
  for (const item of array) {
    const text = String(item || "").replace(/\s+/g, " ").trim();
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    cleaned.push(text);
    if (cleaned.length >= 12) break;
  }
  return cleaned;
}

function fieldConfidenceLabel(items = []) {
  if (!items.length) return "low";
  if (items.some((item) => item.confidence === "high" || item.sourceStrength === "strong")) return "high";
  if (items.some((item) => item.confidence === "medium" || item.sourceStrength === "medium")) return "medium";
  return "low";
}

module.exports = { createEnrichmentEvidenceService, pageHasShareholderEvidence };
