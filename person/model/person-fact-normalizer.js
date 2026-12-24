(function initWikiPersonFactNormalizer(global) {
  function createPersonFactNormalizer({
    SOURCE_RELIABILITY,
    stripPersonBoilerplate,
    sourceTypeLabel,
    normalizeDisplayLine,
    canonicalFactUrl,
    normalizeFactValue,
    factCompanyName
  } = {}) {
    function normalizeEvidence(evidence = {}) {
      const sourceType = String(evidence.sourceType || "manual").trim();
      return {
        id: String(evidence.id || "").trim(),
        sourceType,
        sourceName: String(evidence.sourceName || sourceTypeLabel(sourceType)).trim(),
        url: String(evidence.url || "").trim(),
        title: String(evidence.title || evidence.sourceName || sourceTypeLabel(sourceType)).trim(),
        publishedAt: String(evidence.publishedAt || "").trim(),
        collectedAt: String(evidence.collectedAt || "").trim(),
        collector: String(evidence.collector || "manual").trim(),
        rawTextHash: String(evidence.rawTextHash || "").trim(),
        excerpt: stripPersonBoilerplate(String(evidence.excerpt || "")).trim(),
        reliability: String(evidence.reliability || SOURCE_RELIABILITY[sourceType] || "medium").trim(),
        usagePolicy: String(evidence.usagePolicy || "manual_input").trim(),
        meta: evidence.meta && typeof evidence.meta === "object" ? evidence.meta : {}
      };
    }

    function normalizeFact(fact = {}) {
      const factType = String(fact.factType || "").trim();
      return {
        id: String(fact.id || "").trim(),
        personId: String(fact.personId || "").trim(),
        factType,
        status: String(fact.status || "pending").trim(),
        confidence: Number.isFinite(Number(fact.confidence)) ? Number(fact.confidence) : 0.5,
        value: fact.value && typeof fact.value === "object" ? fact.value : {},
        normalizedValue: fact.normalizedValue && typeof fact.normalizedValue === "object"
          ? fact.normalizedValue
          : normalizeFactValue(factType, fact.value || {}),
        evidenceIds: Array.isArray(fact.evidenceIds) ? fact.evidenceIds.filter(Boolean) : [],
        createdAt: String(fact.createdAt || "").trim(),
        updatedAt: String(fact.updatedAt || "").trim(),
        acceptedAt: String(fact.acceptedAt || "").trim(),
        rejectedReason: String(fact.rejectedReason || "").trim()
      };
    }

    function factKey(fact = {}) {
      const value = fact.normalizedValue || fact.value || {};
      if (fact.factType === "work_experience" || fact.factType === "current_role") {
        const companyKey = factCompanyName(value) || value.rawOrganization || value.canonicalOrganization || "";
        return `${fact.factType}:${companyKey}:${value.role}:${value.startDate}:${value.endDate || value.period || ""}`;
      }
      if (fact.factType === "education") return `${fact.factType}:${value.school}:${value.degree}:${value.field}`;
      if (fact.factType === "news") return `${fact.factType}:${normalizeDisplayLine(value.title || value.summary || value.url || "")}`;
      if (fact.factType === "opinion") return `${fact.factType}:${normalizeDisplayLine(value.claim || value.summary || value.url || "")}`;
      if (fact.factType === "external_link") return `${fact.factType}:${canonicalFactUrl(value.url || value.sourceUrl || "") || value.label || value.title || value.sourceName || ""}`;
      return `${fact.factType}:${JSON.stringify(value)}`;
    }

    return {
      factKey,
      normalizeEvidence,
      normalizeFact
    };
  }

  const api = { createPersonFactNormalizer };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactNormalizer = api;
})(typeof window !== "undefined" ? window : globalThis);
