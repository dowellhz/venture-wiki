(function initWikiPersonFactTextExtraction(global) {
  function createPersonFactTextExtraction({
    SOURCE_RELIABILITY,
    attachFactSource,
    buildFact,
    compactText,
    detectSourceType,
    extractNaturalFacts,
    id,
    isPersonBoilerplateText,
    mergeFacts,
    normalizeEvidence,
    now,
    parseHistoryRows,
    splitMeaningfulLines
  } = {}) {
    function extractCandidateFactsFromText({ personId = "", text = "", source = {}, defaultStatus = "pending", allowNaturalFactExtraction = false } = {}) {
      const evidence = normalizeEvidence({
        ...source,
        id: source.id || id("evidence", [personId, source.url, source.title, text.slice(0, 120)]),
        sourceType: source.sourceType || detectSourceType(source.url, source.sourceName, text),
        collectedAt: source.collectedAt || now(),
        collector: source.collector || "manual_text",
        excerpt: source.excerpt || compactText(text, 600),
        reliability: source.reliability || SOURCE_RELIABILITY[source.sourceType] || "medium",
        usagePolicy: source.usagePolicy || "manual_input"
      });
      const facts = [];
      // Boundary rule: this model may parse explicit structured rows only.
      // Natural-language understanding and field splitting must be done by the AI cleaner.
      for (const row of parseHistoryRows(text)) {
        facts.push(buildFact({
          personId,
          factType: row.kind,
          status: defaultStatus,
          confidence: source.sourceType === "career_profile" ? 0.95 : (row.kind === "education" ? 0.72 : 0.76),
          value: attachFactSource(row.value, evidence),
          evidenceIds: [evidence.id]
        }));
      }
      for (const line of splitMeaningfulLines(text)) {
        if (isPersonBoilerplateText(line)) continue;
        if (allowNaturalFactExtraction) {
          for (const naturalFact of extractNaturalFacts(line, source)) {
            facts.push(buildFact({
              personId,
              factType: naturalFact.kind,
              status: defaultStatus,
              confidence: naturalFact.confidence,
              value: naturalFact.value,
              evidenceIds: [evidence.id]
            }));
          }
        }
        if (allowNaturalFactExtraction) {
          if (/观点|认为|表示|提到|强调|判断/.test(line)) {
            facts.push(buildFact({
              personId,
              factType: "opinion",
              status: defaultStatus,
              confidence: 0.68,
              value: { claim: line, sourceName: evidence.sourceName, url: evidence.url },
              evidenceIds: [evidence.id]
            }));
          } else if (/发布|融资|任命|加入|离任|完成|宣布/.test(line)) {
            facts.push(buildFact({
              personId,
              factType: "news",
              status: defaultStatus,
              confidence: 0.66,
              value: { title: line, summary: line, sourceName: evidence.sourceName, url: evidence.url },
              evidenceIds: [evidence.id]
            }));
          }
        }
      }
      return { evidence: [evidence], facts: mergeFacts([], facts) };
    }

    return { extractCandidateFactsFromText };
  }

  const api = { createPersonFactTextExtraction };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactTextExtraction = api;
})(typeof window !== "undefined" ? window : globalThis);
