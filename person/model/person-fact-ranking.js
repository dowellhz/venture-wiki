(function initWikiPersonFactRanking(global) {
  function preferCareerProfileFacts(facts = []) {
    const careerFacts = (facts || []).filter((fact) => sourceTrustScore(fact) >= 5);
    return careerFacts.length ? careerFacts : facts;
  }

  function preferredFact(left = {}, right = {}) {
    const leftScore = sourceTrustScore(left) * 1000 + factCompletenessScore(left);
    const rightScore = sourceTrustScore(right) * 1000 + factCompletenessScore(right);
    return rightScore > leftScore ? right : left;
  }

  function sourceTrustScore(fact = {}) {
    const value = fact.normalizedValue || fact.value || {};
    const sourceType = String(value.sourceType || "").trim();
    if (sourceType === "career_profile") return 5;
    if (sourceType === "internal" || sourceType === "official") return 4;
    if (sourceType === "media") return 2;
    return 1;
  }

  function factCompletenessScore(fact = {}) {
    const value = fact.normalizedValue || fact.value || {};
    return Object.values(value).filter((item) => String(item || "").trim()).length + String(value.description || value.summary || "").length / 1000;
  }

  const api = {
    preferCareerProfileFacts,
    preferredFact,
    sourceTrustScore,
    factCompletenessScore
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactRanking = api;
})(typeof window !== "undefined" ? window : globalThis);
