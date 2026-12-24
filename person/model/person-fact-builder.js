(function initWikiPersonFactBuilder(global) {
  function createPersonFactBuilder({
    factKey,
    id,
    normalizeEvidence,
    normalizeFact,
    normalizeFactValue,
    now,
    preferredFact
  } = {}) {
    function buildInternalEvidence({ personId = "", sourceEntry = {}, claimPath = "", excerpt = "" } = {}) {
      const sourceName = sourceEntry.title ? `公司条目：${sourceEntry.title}` : "公司条目";
      const title = claimPath ? `${sourceName} / ${claimPath}` : sourceName;
      return normalizeEvidence({
        id: id("evidence", [personId, sourceEntry.id, claimPath, excerpt]),
        sourceType: "internal",
        sourceName,
        title,
        url: "",
        collectedAt: now(),
        collector: "ceo_seed",
        excerpt,
        reliability: "medium",
        usagePolicy: "manual_input",
        meta: {
          entryId: sourceEntry.id || "",
          entryTitle: sourceEntry.title || "",
          claimPath
        }
      });
    }

    function buildFact({ personId = "", factType = "", value = {}, evidenceIds = [], status = "accepted", confidence = 0.75 } = {}) {
      const normalizedValue = normalizeFactValue(factType, value);
      return normalizeFact({
        id: id("fact", [personId, factType, JSON.stringify(normalizedValue), evidenceIds.join("|")]),
        personId,
        factType,
        status,
        confidence,
        value,
        normalizedValue,
        evidenceIds,
        createdAt: now(),
        updatedAt: now()
      });
    }

    function mergeEvidence(existing = [], next = []) {
      const byKey = new Map();
      for (const evidence of [...existing, ...next].map(normalizeEvidence)) {
        const key = evidence.url || `${evidence.sourceType}:${evidence.sourceName}:${evidence.title}:${evidence.excerpt}`;
        if (!key.trim()) continue;
        const current = byKey.get(key);
        if (!current || evidence.excerpt.length > current.excerpt.length) byKey.set(key, evidence);
      }
      return Array.from(byKey.values());
    }

    function mergeFacts(existing = [], next = []) {
      const byKey = new Map();
      for (const fact of [...existing, ...next].map(normalizeFact)) {
        const key = factKey(fact);
        if (!key) continue;
        const current = byKey.get(key);
        if (!current) {
          byKey.set(key, fact);
          continue;
        }
        const winner = preferredFact(current, fact);
        byKey.set(key, {
          ...winner,
          confidence: Math.max(Number(current.confidence || 0), Number(fact.confidence || 0)),
          evidenceIds: Array.from(new Set([...(current.evidenceIds || []), ...(fact.evidenceIds || [])])),
          updatedAt: fact.updatedAt || current.updatedAt
        });
      }
      return Array.from(byKey.values());
    }

    return {
      buildFact,
      buildInternalEvidence,
      mergeEvidence,
      mergeFacts
    };
  }

  const api = { createPersonFactBuilder };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactBuilder = api;
})(typeof window !== "undefined" ? window : globalThis);
