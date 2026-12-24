const { companyNamesExactOrSafeNested } = require("../../shared-company/company-name-match-utils.js");

function resolvePersonCompanyEntity({
  factType = "",
  value = {},
  contextCompanyNames = [],
  source = "person_fact_cleaner"
} = {}) {
  const rawOrganization = firstText(value.rawOrganization, value.organization, value.companyName);
  const canonicalOrganization = firstText(value.canonicalOrganization, value.organization, value.companyName);
  const organizationType = normalizeOrganizationType(value.organizationType);
  const role = firstText(value.role, value.title);
  const baseValue = {
    ...value,
    rawOrganization: rawOrganization || value.rawOrganization || "",
    canonicalOrganization: canonicalOrganization || value.canonicalOrganization || "",
    organizationType,
    entityResolutionSource: source
  };
  if (!rawOrganization && !canonicalOrganization) {
    return reject(baseValue, "missing_organization");
  }
  if (!role && (factType === "current_role" || factType === "work_experience")) {
    return reject(baseValue, "missing_role");
  }
  if (["headline", "product", "technology", "event"].includes(organizationType)) {
    return reject(baseValue, `organization_type_${organizationType}`);
  }

  const contextMatch = resolveAgainstContext({
    rawOrganization,
    canonicalOrganization,
    matchesContextCompany: value.matchesContextCompany,
    contextCompanyNames
  });
  if (contextMatch.resolved) {
    return accept({
      ...baseValue,
      organization: contextMatch.companyName,
      resolvedCompanyName: contextMatch.companyName,
      resolvedCompanyMatch: contextMatch.matchType,
      matchesContextCompany: true
    });
  }

  if (value.companyEntryId || value.companyId) {
    return accept({
      ...baseValue,
      organization: canonicalOrganization || rawOrganization,
      resolvedCompanyName: canonicalOrganization || rawOrganization,
      resolvedCompanyMatch: "company_id",
      matchesContextCompany: Boolean(value.matchesContextCompany)
    });
  }

  if (factType === "current_role" && contextCompanyNames.length) {
    return reject({
      ...baseValue,
      organization: canonicalOrganization || rawOrganization,
      matchesContextCompany: false
    }, "unresolved_current_company");
  }

  if (organizationType === "alias" && factType === "current_role") {
    return reject(baseValue, "unresolved_alias");
  }

  return accept({
    ...baseValue,
    organization: canonicalOrganization || rawOrganization,
    resolvedCompanyName: factType === "current_role" ? (canonicalOrganization || rawOrganization) : "",
    resolvedCompanyMatch: factType === "current_role" ? "no_context" : "",
    matchesContextCompany: Boolean(value.matchesContextCompany)
  });
}

function resolveAgainstContext({ rawOrganization = "", canonicalOrganization = "", matchesContextCompany = false, contextCompanyNames = [] } = {}) {
  const names = contextCompanyNames.map((item) => String(item || "").trim()).filter(Boolean);
  if (!names.length) return { resolved: false };
  const candidates = [canonicalOrganization, rawOrganization].map((item) => String(item || "").trim()).filter(Boolean);
  const matchedName = names.find((name) => {
    return candidates.some((candidate) => companyNamesExactOrSafeNested(candidate, name));
  });
  if (matchedName) return { resolved: true, companyName: matchedName, matchType: "context_name" };
  if (matchesContextCompany === true) return { resolved: true, companyName: names[0], matchType: "ai_context_match" };
  return { resolved: false };
}

function accept(value = {}) {
  return {
    accepted: true,
    value: {
      ...value,
      entityResolutionStatus: "resolved",
      entityRejectReason: ""
    }
  };
}

function reject(value = {}, reason = "unresolved") {
  return {
    accepted: false,
    reason,
    value: {
      ...value,
      entityResolutionStatus: "rejected",
      entityRejectReason: reason
    }
  };
}

function normalizeOrganizationType(value = "") {
  const text = String(value || "").trim();
  return ["company", "alias", "product", "headline", "technology", "event", "unknown"].includes(text) ? text : "unknown";
}

function firstText(...values) {
  return values.map((item) => String(item || "").trim()).find(Boolean) || "";
}

module.exports = {
  resolvePersonCompanyEntity
};
