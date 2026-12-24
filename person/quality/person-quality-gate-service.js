(function initWikiPersonQualityGate(global) {
function evaluatePersonFacts({
  facts = [],
  evidence = [],
  personName = "",
  personAliases = [],
  companyAliases = []
} = {}) {
  const evidenceById = new Map((evidence || []).map((item) => [item.id, item]));
  const accepted = [];
  const conflicted = [];
  const skipped = [];
  for (const fact of facts || []) {
    const decision = decideFact({ fact, evidenceById, personName, personAliases, companyAliases });
    if (decision.status === "accepted") {
      accepted.push({
        ...fact,
        status: "accepted",
        acceptedAt: fact.acceptedAt || new Date().toISOString(),
        rejectedReason: ""
      });
    } else if (decision.status === "conflicted") {
      conflicted.push({ ...fact, status: "conflicted", rejectedReason: decision.reason });
    } else {
      skipped.push({
        fact,
        reason: decision.reason,
        factType: fact.factType || "",
        evidenceIds: fact.evidenceIds || []
      });
    }
  }
  return { accepted, conflicted, skipped };
}

function decideFact({ fact = {}, evidenceById = new Map(), personName = "", personAliases = [], companyAliases = [] } = {}) {
  const value = fact.normalizedValue || fact.value || {};
  const evidences = (fact.evidenceIds || []).map((id) => evidenceById.get(id)).filter(Boolean);
  if (!evidences.length) return skipped("missing_evidence");
  if (fact.factType === "risk") return conflicted("risk_requires_manual_review");
  if (evidences.some(isBlockedEvidence)) return skipped("source_blocked_or_link_only");
  if (!evidenceMatchesContext(evidences, personName, personAliases, companyAliases, fact.factType)) return skipped("missing_person_company_context");
  if (fact.factType === "current_role") {
    if (!value.organization || !value.role) return skipped("current_role_missing_core_fields");
    if (!matchesCompany(value.organization, companyAliases)) return skipped("current_role_company_mismatch");
    return accepted();
  }
  if (fact.factType === "work_experience") {
    if (!value.organization || !value.role) return skipped("work_experience_missing_core_fields");
    return accepted();
  }
  if (fact.factType === "education") {
    if (!value.school || !(value.degree || value.field || value.period || value.endDate)) return skipped("education_missing_core_fields");
    return accepted();
  }
  if (fact.factType === "profile") {
    if (!(value.summary || value.text)) return skipped("profile_missing_summary");
    return accepted();
  }
  if (fact.factType === "external_link") {
    if (!value.url) return skipped("external_link_missing_url");
    return accepted();
  }
  if (fact.factType === "news") {
    if (!(value.url || value.sourceName || value.title)) return skipped("news_missing_source");
    return accepted();
  }
  if (fact.factType === "opinion") {
    if (!(value.claim || value.summary)) return skipped("opinion_missing_claim");
    return accepted();
  }
  return skipped("unsupported_fact_type");
}

function evidenceMatchesContext(evidences = [], personName = "", personAliases = [], companyAliases = [], factType = "") {
  const text = evidences.map(evidenceText).join("\n");
  const names = [personName, ...(Array.isArray(personAliases) ? personAliases : [])].filter(Boolean);
  if (names.length && !names.some((name) => text.includes(name))) return false;
  if (factType !== "current_role") return true;
  if (companyAliases.length && !companyAliases.some((company) => company && text.includes(company))) return false;
  return true;
}

function isBlockedEvidence(evidence = {}) {
  const fetchStatus = String(evidence.meta?.fetchStatus || evidence.fetchStatus || "").trim();
  const usagePolicy = String(evidence.usagePolicy || evidence.meta?.usagePolicy || "").trim();
  return fetchStatus.startsWith("blocked_") || ["http_error", "manual_required"].includes(fetchStatus) || usagePolicy === "link_only";
}

function evidenceText(evidence = {}) {
  return [
    evidence.title,
    evidence.sourceName,
    evidence.excerpt,
    evidence.url,
    ...(Array.isArray(evidence.meta?.matchedContext) ? evidence.meta.matchedContext : [])
  ].map((item) => String(item || "")).join(" ");
}

function matchesCompany(value = "", companyAliases = []) {
  const text = normalizeLookup(value);
  return !companyAliases.length || companyAliases.some((company) => {
    const normalized = normalizeLookup(company);
    return normalized && (text.includes(normalized) || normalized.includes(text));
  });
}

function normalizeLookup(value = "") {
  return String(value || "").toLowerCase().replace(/\s+/g, "").trim();
}

function accepted() {
  return { status: "accepted", reason: "" };
}

function skipped(reason) {
  return { status: "skipped", reason };
}

function conflicted(reason) {
  return { status: "conflicted", reason };
}

const api = {
  evaluatePersonFacts,
  decideFact
};
if (typeof module !== "undefined" && module.exports) module.exports = api;
global.WikiPersonQualityGate = api;
})(typeof window !== "undefined" ? window : globalThis);
