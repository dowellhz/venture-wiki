const { claimsFromCompanyFieldEvidence, claimsFromPersonFacts } = require("../shared/fact-claim-model.js");
const { summarizeClaims } = require("../shared/claim-summary-service.js");

function rebuildEntryClaims(entry = {}) {
  if (!entry?.id) return [];
  if (entry.type === "公司") {
    return claimsFromCompanyFieldEvidence(entry, entry.fieldEvidence || []);
  }
  if (entry.type === "人物") {
    return claimsFromPersonFacts(entry, entry.personFacts || [], entry.evidence || []);
  }
  return [];
}

function attachEntryClaims(entry = {}) {
  if (!entry?.id) return entry;
  const claims = rebuildEntryClaims(entry);
  if (claims.length) {
    entry.claims = claims;
    entry.claimSummary = summarizeClaims(claims);
  } else {
    if (Array.isArray(entry.claims)) delete entry.claims;
    if (entry.claimSummary) delete entry.claimSummary;
  }
  return entry;
}

module.exports = {
  attachEntryClaims,
  rebuildEntryClaims
};
