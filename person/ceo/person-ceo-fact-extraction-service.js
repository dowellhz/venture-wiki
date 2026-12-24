const { evaluatePersonFacts } = require("../quality/person-quality-gate-service.js");
const {
  compactText,
  pageText,
  sourceNameFromUrl,
  sourceTypeFromPage
} = require("./person-ceo-public-pages.js");

async function buildCandidateFactsFromPages({
  factModel,
  person = {},
  personName = "",
  personNames = [],
  company = {},
  companyAliases = [],
  pages = [],
  personFactCleaner = null,
  appendAuditEvent = async () => {},
  context = {}
} = {}) {
  const evidence = [];
  const rawFacts = [];
  const skippedEvidence = [];
  for (const page of pages || []) {
    const text = pageText(page);
    const sourceType = sourceTypeFromPage(page);
    const source = {
      sourceType,
      sourceName: page.sourceName || sourceNameFromUrl(page.url) || page.title || "公开资料",
      url: page.url || "",
      title: page.title || page.url || `${personName} 公开资料`,
      collector: "person_ceo_enrichment",
      usagePolicy: "extractable",
      reliability: sourceType === "career_profile" ? "medium" : "medium",
      excerpt: compactText(text, 600),
      meta: {
        companyId: company.id || "",
        companyName: company.title || "",
        matchedBy: page.personMatchStrength || "person_and_company",
        queryIntent: page.queryIntent || "",
        query: page.query || "",
        matchedContext: [personName, ...personNames, company.title, ...companyAliases].filter(Boolean)
      }
    };
    const candidate = await extractFactsFromEvidence({ factModel, personId: person.id, text, source });
    evidence.push(...candidate.evidence);
    rawFacts.push(...candidate.facts);
    const evidenceId = candidate.evidence?.[0]?.id;
    if (evidenceId && page.url) {
      rawFacts.push(factModel.buildFact({
        personId: person.id,
        factType: "external_link",
        status: "accepted",
        confidence: source.sourceType === "career_profile" ? 0.72 : 0.62,
        value: {
          label: source.sourceName || source.title || "公开资料",
          title: source.title,
          url: page.url,
          sourceName: source.sourceName,
          sourceType: source.sourceType
        },
        evidenceIds: [evidenceId]
      }));
    }
  }
  const mergedEvidence = factModel.mergeEvidence([], evidence);
  const cleanedRawFacts = await cleanRawFactsWithAi({
    personFactCleaner,
    personId: person.id,
    rawFacts,
    evidence: mergedEvidence,
    personName,
    companyName: company.title || "",
    appendAuditEvent,
    context
  });
  const gated = evaluatePersonFacts({
    facts: factModel.mergeFacts([], cleanedRawFacts),
    evidence: mergedEvidence,
    personName,
    personAliases: personNames,
    companyAliases: [company.title, ...companyAliases].filter(Boolean)
  });
  return {
    evidence: mergedEvidence,
    facts: factModel.mergeFacts([], gated.accepted),
    conflicted: factModel.mergeFacts([], gated.conflicted),
    skipped: [...gated.skipped, ...skippedEvidence]
  };
}

async function cleanRawFactsWithAi({
  personFactCleaner = null,
  personId = "",
  rawFacts = [],
  evidence = [],
  personName = "",
  companyName = "",
  appendAuditEvent = async () => {},
  context = {}
} = {}) {
  if (!personFactCleaner?.cleanFacts || (!rawFacts.length && !evidence.length)) return rawFacts;
  try {
    context.reportProgress?.({
      stage: "person-facts-cleaning",
      stageIndex: 5,
      status: "running",
      message: `正在按人物事实格式清洗「${personName}」候选事实。`,
      detail: `候选事实 ${rawFacts.length} 条`
    });
    const cleaned = await personFactCleaner.cleanFacts({
      personName,
      companyName,
      personId: personId || rawFacts.find((fact) => fact.personId)?.personId || "",
      facts: rawFacts,
      evidence,
      signal: context.signal,
      context
    });
    return Array.isArray(cleaned) ? cleaned : rawFacts;
  } catch (error) {
    if (context.modelCallBudget) throw error;
    await appendAuditEvent("person.fact_clean.failed", {
      actor: "人物事实清洗",
      personName,
      companyName,
      reason: error.message || String(error)
    }).catch(() => {});
    return rawFacts;
  }
}

async function extractFactsFromEvidence({ factModel, personId = "", text = "", source = {} } = {}) {
  return factModel.extractCandidateFactsFromText({
    personId,
    text,
    source,
    defaultStatus: "accepted",
    allowNaturalFactExtraction: false
  });
}

module.exports = {
  buildCandidateFactsFromPages,
  cleanRawFactsWithAi,
  extractFactsFromEvidence
};
