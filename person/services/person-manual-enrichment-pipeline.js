(function initWikiPersonManualEnrichmentPipeline(global) {
const { evaluatePersonFacts } = typeof require === "function"
  ? require("../quality/person-quality-gate-service.js")
  : global.WikiPersonQualityGate;

function createPersonManualEnrichmentPipeline({ factModel } = {}) {
  if (!factModel?.extractCandidateFactsFromText) {
    throw new Error("person manual enrichment pipeline requires factModel");
  }

  function run(entry = {}, payload = {}, mode = "manual_text") {
    const text = String(payload.text || payload.content || payload.excerpt || "").trim();
    const context = buildPersonContext(entry);
    const candidate = factModel.extractCandidateFactsFromText({
      personId: entry.id,
      text,
      source: {
        sourceType: payload.sourceType || "",
        sourceName: payload.sourceName || sourceNameFromUrl(payload.url) || "人工补全",
        url: payload.url || "",
        title: payload.title || payload.url || "人工补全",
        collector: mode,
        usagePolicy: "extractable",
        reliability: "medium",
        meta: {
          matchedBy: "manual_person_attachment",
          matchedContext: context.matchedContext
        }
      },
      defaultStatus: "accepted",
      allowNaturalFactExtraction: false
    });
    const gated = evaluatePersonFacts({
      facts: candidate.facts,
      evidence: candidate.evidence,
      personName: entry.title || "",
      personAliases: context.personAliases,
      companyAliases: context.companyAliases
    });
    return {
      evidence: candidate.evidence,
      facts: factModel.mergeFacts([], [...gated.accepted, ...gated.conflicted]),
      skipped: gated.skipped,
      conflicted: gated.conflicted
    };
  }

  return { run };
}

function buildPersonContext(entry = {}) {
  const profile = entry.personProfile || {};
  const relations = Array.isArray(profile.companyRelations) ? profile.companyRelations : [];
  const personAliases = uniqueStrings([
    ...(Array.isArray(profile.aliases) ? profile.aliases : []),
    ...(Array.isArray(entry.aliases) ? entry.aliases : [])
  ]);
  const companyAliases = uniqueStrings([
    ...(Array.isArray(profile.currentCompanies) ? profile.currentCompanies : []),
    ...relations.map((relation) => relation.companyName)
  ]);
  return {
    personAliases,
    companyAliases,
    matchedContext: uniqueStrings([entry.title, ...personAliases, ...companyAliases])
  };
}

function uniqueStrings(values = []) {
  return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
}

function sourceNameFromUrl(url = "") {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

const api = {
  buildPersonContext,
  createPersonManualEnrichmentPipeline
};
if (typeof module !== "undefined" && module.exports) module.exports = api;
global.WikiPersonManualEnrichmentPipeline = api;
})(typeof window !== "undefined" ? window : globalThis);
