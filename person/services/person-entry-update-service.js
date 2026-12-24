const { create: createPersonFactModel } = require("../model/person-fact-model.js");

function createPersonEntryUpdateService({
  factModel = null,
  now = () => new Date().toISOString(),
  id = stableId
} = {}) {
  const model = factModel || createPersonFactModel({ now, id });

  function applyPersonSourceCandidates(entry = {}, candidateResult = {}, job = {}) {
    entry.evidence = model.mergeEvidence(entry.evidence || [], candidateResult.evidence || []);
    entry.personFacts = model.mergeFacts(entry.personFacts || [], candidateResult.facts || []);
    appendPersonEnrichmentRecord(entry, job);
    rebuildPersonDerivedFields(entry);
    entry.personProfile = {
      ...(entry.personProfile || {}),
      dataStatus: entry.personProfile?.dataStatus === "seeded" ? "enriched" : (entry.personProfile?.dataStatus || "enriched")
    };
    finalizePersonProfileText(entry);
    entry.updatedAt = now();
    return entry;
  }

  function applyPersonCeoEnrichmentResult(person = {}, result = {}, options = {}) {
    const {
      payload = {},
      status = "enriched",
      queries = [],
      usablePages = [],
      researchPlan = null,
      existingFacts = null
    } = options;
    const baseExistingFacts = Array.isArray(existingFacts) ? existingFacts : (person.personFacts || []);
    const coverage = summarizePersonCoverage(result);
    const entry = {
      ...person,
      evidence: model.mergeEvidence(person.evidence || [], result.evidence || []),
      personFacts: model.mergeFacts(baseExistingFacts, [
        ...(result.facts || []),
        ...(result.conflicted || [])
      ]),
      updatedAt: now()
    };
    appendPersonEnrichmentRecord(entry, {
      id: payload.jobId || "",
      mode: payload.mode || "ceo_profile_refresh",
      status: coverage.status,
      createdAt: now(),
      updatedAt: now(),
      result: {
        plan: researchPlan,
        queries,
        usablePages: usablePages.length,
        evidence: result.evidence?.length || 0,
        facts: result.facts?.length || 0,
        coverageStatus: coverage.status,
        lowCoverage: coverage.lowCoverage,
        skipped: result.skipped || [],
        conflicted: result.conflicted?.length || 0
      }
    });
    rebuildPersonDerivedFields(entry);
    entry.personProfile = {
      ...model.updateProfileFromFacts(entry),
      dataStatus: preservePersonDataStatus(entry.personProfile?.dataStatus, status),
      coverageStatus: coverage.status,
      lowCoverage: coverage.lowCoverage,
      enrichmentUpdatedAt: now(),
      enrichmentStatus: "completed",
      enrichmentError: "",
      enrichmentPreviousDataStatus: "",
      sourceCoverage: {
        ...(entry.personProfile?.sourceCoverage || {}),
        profile: result.evidence?.length ? "public" : (entry.personProfile?.sourceCoverage?.profile || "internal"),
        news: result.facts?.some((fact) => fact.factType === "news") ? "public" : (entry.personProfile?.sourceCoverage?.news || ""),
        opinions: result.facts?.some((fact) => fact.factType === "opinion") ? "public" : (entry.personProfile?.sourceCoverage?.opinions || "")
      },
      ceoEnrichmentSignature: String(payload.enrichmentSignature || ""),
      relevantSourceRevision: String(payload.relevantSourceRevision || ""),
      profileCoverageRevision: String(payload.profileCoverageRevision || "")
    };
    finalizePersonProfileText(entry);
    return entry;
  }

  function rebuildPersonDerivedFields(entry = {}) {
    entry.sections = model.buildSectionsFromFacts(entry);
    entry.summary = model.buildProfileSummary(entry) || entry.summary || "";
    entry.personProfile = {
      ...(entry.personProfile || {}),
      ...model.updateProfileFromFacts(entry)
    };
    finalizePersonProfileText(entry);
    return entry;
  }

  function appendPersonEnrichmentRecord(entry = {}, record = {}) {
    entry.personEnrichmentJobs = [record, ...(Array.isArray(entry.personEnrichmentJobs) ? entry.personEnrichmentJobs : [])].slice(0, 50);
    return entry;
  }

  function finalizePersonProfileText(entry = {}) {
    if (entry.type !== "人物") return entry;
    entry.personProfile = {
      ...(entry.personProfile || {}),
      profileText: entry.personProfile?.profileText || entry.sections?.人物简介 || entry.summary || ""
    };
    entry.companyIntro = "";
    return entry;
  }

  return {
    applyPersonSourceCandidates,
    applyPersonCeoEnrichmentResult,
    appendPersonEnrichmentRecord,
    rebuildPersonDerivedFields,
    finalizePersonProfileText
  };
}

function preservePersonDataStatus(current = "", next = "enriched") {
  const value = String(current || "").trim();
  if (["verified", "published", "manual_verified"].includes(value)) return value;
  return next || value || "enriched";
}

function summarizePersonCoverage(result = {}) {
  const factCount = Array.isArray(result.facts) ? result.facts.length : 0;
  const evidenceCount = Array.isArray(result.evidence) ? result.evidence.length : 0;
  const lowCoverage = factCount <= 2;
  return {
    facts: factCount,
    evidence: evidenceCount,
    lowCoverage,
    status: lowCoverage ? "low_coverage" : "published"
  };
}

function stableId(prefix, parts = []) {
  const text = parts.map((item) => String(item || "")).join("|");
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  return `${prefix}_${Math.abs(hash).toString(36)}`;
}

module.exports = {
  createPersonEntryUpdateService,
  preservePersonDataStatus,
  summarizePersonCoverage
};
