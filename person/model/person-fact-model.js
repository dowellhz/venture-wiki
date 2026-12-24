(function initWikiPersonFactModel(global) {
  const personFactConstants = typeof require === "function"
    ? require("./person-fact-constants.js")
    : global.WikiPersonFactConstants;
  const {
    FACT_SECTION_MAP,
    MANAGED_PERSON_SECTIONS,
    SOURCE_RELIABILITY
  } = personFactConstants;
  const personFactUtils = typeof require === "function"
    ? require("./person-fact-utils.js")
    : global.WikiPersonFactUtils;
  const {
    normalizeDisplayLine,
    stripPersonBoilerplate,
    isPersonBoilerplateText,
    canonicalFactUrl,
    compactPeriod,
    normalizeDate,
    sourceTypeLabel,
    compactText,
    stableId
  } = personFactUtils;
  const personFactEducation = typeof require === "function"
    ? require("./person-fact-education.js")
    : global.WikiPersonFactEducation;
  const {
    normalizeEducationFactValue,
    isDisplayableEducationFact
  } = personFactEducation;
  const personFactCandidateParser = typeof require === "function"
    ? require("./person-fact-candidate-parser.js")
    : global.WikiPersonFactCandidateParser;
  const {
    parseHistoryRows,
    extractNaturalFacts,
    splitMeaningfulLines,
    detectSourceType,
    attachFactSource
  } = personFactCandidateParser;
  const personFactRanking = typeof require === "function"
    ? require("./person-fact-ranking.js")
    : global.WikiPersonFactRanking;
  const {
    preferCareerProfileFacts,
    preferredFact,
    factCompletenessScore
  } = personFactRanking;
  const personFactFormatter = typeof require === "function"
    ? require("./person-fact-formatter.js")
    : global.WikiPersonFactFormatter;
  const {
    createPersonFactFormatter,
    factDisplayKey
  } = personFactFormatter;
  const personFactNormalizer = typeof require === "function"
    ? require("./person-fact-normalizer.js")
    : global.WikiPersonFactNormalizer;
  const { createPersonFactNormalizer } = personFactNormalizer;
  const personFactWork = typeof require === "function"
    ? require("./person-fact-work.js")
    : global.WikiPersonFactWork;
  const { createPersonFactWork } = personFactWork;
  const personFactProfile = typeof require === "function"
    ? require("./person-fact-profile.js")
    : global.WikiPersonFactProfile;
  const { createPersonFactProfile } = personFactProfile;
  const personFactSections = typeof require === "function"
    ? require("./person-fact-sections.js")
    : global.WikiPersonFactSections;
  const { createPersonFactSections } = personFactSections;
  const personFactTextExtraction = typeof require === "function"
    ? require("./person-fact-text-extraction.js")
    : global.WikiPersonFactTextExtraction;
  const { createPersonFactTextExtraction } = personFactTextExtraction;
  const personFactBuilder = typeof require === "function"
    ? require("./person-fact-builder.js")
    : global.WikiPersonFactBuilder;
  const { createPersonFactBuilder } = personFactBuilder;
  const {
    formatFactForSection
  } = createPersonFactFormatter({ factCompanyName });
  const {
    factKey,
    normalizeEvidence,
    normalizeFact
  } = createPersonFactNormalizer({
    SOURCE_RELIABILITY,
    stripPersonBoilerplate,
    sourceTypeLabel,
    normalizeDisplayLine,
    canonicalFactUrl,
    normalizeFactValue,
    factCompanyName
  });
  const {
    dedupePersonWorkFacts,
    mergeCurrentWorkFacts,
    mergeRoleText,
    isDisplayableWorkFact,
    isLikelyOrganizationName
  } = createPersonFactWork({
    normalizeFact,
    normalizeFactValue,
    preferredFact,
    factCompletenessScore,
    normalizeDisplayLine,
    compactPeriod,
    factCompanyName
  });
  const {
    buildProfileSummary,
    profileCurrentRoleFacts,
    updateProfileFromFacts
  } = createPersonFactProfile({
    acceptedFacts,
    preferCareerProfileFacts,
    dedupePersonWorkFacts,
    mergeCurrentWorkFacts,
    mergeRoleText,
    isDisplayableWorkFact,
    isDisplayableEducationFact,
    compactPeriod,
    normalizeDisplayLine,
    factCompanyName
  });
  const { buildSectionsFromFacts } = createPersonFactSections({
    acceptedFacts,
    buildProfileSummary,
    profileCurrentRoleFacts,
    dedupePersonWorkFacts,
    mergeCurrentWorkFacts,
    preferCareerProfileFacts,
    factCompletenessScore,
    isDisplayableWorkFact,
    isDisplayableEducationFact,
    factCompanyName,
    formatFactForSection,
    factDisplayKey,
    normalizeEvidence,
    normalizeDisplayLine,
    stripPersonBoilerplate,
    isPersonBoilerplateText,
    canonicalFactUrl,
    sourceTypeLabel,
    MANAGED_PERSON_SECTIONS
  });

  function create(deps = {}) {
    const now = deps.now || (() => new Date().toISOString());
    const id = deps.id || stableId;
    const {
      buildFact,
      buildInternalEvidence,
      mergeEvidence,
      mergeFacts
    } = createPersonFactBuilder({
      factKey,
      id,
      normalizeEvidence,
      normalizeFact,
      normalizeFactValue,
      now,
      preferredFact
    });

    const { extractCandidateFactsFromText } = createPersonFactTextExtraction({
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
    });

    function applyFactDecision(entry = {}, factId = "", decision = {}) {
      const facts = Array.isArray(entry.personFacts) ? entry.personFacts : [];
      const nextFacts = facts.map((fact) => {
        if (fact.id !== factId) return fact;
        const status = decision.status || fact.status;
        return {
          ...fact,
          status,
          rejectedReason: status === "rejected" ? (decision.reason || fact.rejectedReason || "") : fact.rejectedReason || "",
          acceptedAt: status === "accepted" ? now() : fact.acceptedAt || "",
          updatedAt: now()
        };
      });
      const nextEntry = {
        ...entry,
        personFacts: nextFacts,
        updatedAt: now()
      };
      nextEntry.sections = buildSectionsFromFacts(nextEntry);
      nextEntry.summary = buildProfileSummary(nextEntry) || nextEntry.summary || "";
      nextEntry.personProfile = updateProfileFromFacts(nextEntry);
      nextEntry.companyIntro = nextEntry.type === "人物" ? "" : nextEntry.companyIntro;
      return nextEntry;
    }

    function rebuildPersonDerivedFields(entry = {}) {
      if (!entry || entry.type !== "人物" || !Array.isArray(entry.personFacts) || !entry.personFacts.length) return entry;
      const cleanProfileBase = {
        ...(entry.personProfile || {}),
        currentCompanies: [],
        companyRelations: []
      };
      const draft = {
        ...entry,
        personProfile: cleanProfileBase
      };
      const sections = buildSectionsFromFacts(draft);
      const personProfile = updateProfileFromFacts({
        ...draft,
        sections
      });
      return {
        ...entry,
        sections,
        personProfile
      };
    }

    return {
      FACT_SECTION_MAP,
      buildInternalEvidence,
      buildFact,
      mergeEvidence,
      mergeFacts,
      buildSectionsFromFacts,
      buildProfileSummary,
      extractCandidateFactsFromText,
      applyFactDecision,
      normalizeEvidence,
      normalizeFact,
      normalizeFactValue,
      formatFactForSection,
      acceptedFacts,
      updateProfileFromFacts,
      rebuildPersonDerivedFields
    };
  }

  function acceptedFacts(entry = {}) {
    return (Array.isArray(entry.personFacts) ? entry.personFacts : [])
      .map(normalizeFact)
      .filter((fact) => fact.status === "accepted");
  }

  function normalizeFactValue(factType, value = {}) {
    const clean = {};
    for (const [key, item] of Object.entries(value || {})) clean[key] = typeof item === "string" ? stripPersonBoilerplate(item).replace(/\s+/g, " ").trim() : item;
    if (factType === "work_experience" || factType === "current_role") {
      clean.organization = clean.resolvedCompanyName || clean.organization || clean.canonicalOrganization || clean.companyName || "";
      if (clean.entityResolutionStatus === "rejected") clean.organization = "";
      if (!isLikelyOrganizationName(clean.organization)) clean.organization = "";
      clean.resolvedCompanyName = clean.resolvedCompanyName || (clean.entityResolutionStatus === "resolved" ? clean.organization : "");
      clean.role = clean.role || clean.title || "";
      clean.startDate = normalizeDate(clean.startDate || "");
      clean.endDate = normalizeDate(clean.endDate || "");
      clean.isCurrent = Boolean(factType === "current_role" || clean.isCurrent || /至今|当前|present/i.test(`${clean.endDate} ${clean.period || ""}`));
      if (factType === "current_role" && !clean.period) clean.period = "当前任职";
    }
    if (factType === "education") {
      Object.assign(clean, normalizeEducationFactValue(clean));
    }
    return clean;
  }

  function factCompanyName(value = {}) {
    return String(value.resolvedCompanyName || value.organization || "").trim();
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactModel = api;
})(typeof window !== "undefined" ? window : globalThis);
