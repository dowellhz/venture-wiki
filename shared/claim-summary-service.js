function summarizeClaims(claims = []) {
  const items = Array.isArray(claims) ? claims : [];
  const summary = {
    total: items.length,
    accepted: 0,
    pending: 0,
    conflicted: 0,
    rejected: 0,
    withSources: 0,
    withoutSources: 0,
    byType: {},
    byField: {}
  };
  for (const claim of items) {
    const status = normalizeStatus(claim?.status);
    summary[status] = (summary[status] || 0) + 1;
    const sourceRefs = Array.isArray(claim?.sourceRefs) ? claim.sourceRefs : [];
    if (sourceRefs.length) summary.withSources += 1;
    else summary.withoutSources += 1;
    increment(summary.byType, claim?.claimType || "unknown");
    increment(summary.byField, claim?.fieldKey || claim?.claimType || "unknown");
  }
  summary.coverageRatio = summary.total ? Number((summary.withSources / summary.total).toFixed(4)) : 0;
  summary.reviewRequired = summary.pending > 0 || summary.conflicted > 0 || summary.withoutSources > 0;
  return summary;
}

function summarizeEntryClaims(entry = {}) {
  entry = entry || {};
  return {
    entryId: entry.id || "",
    title: entry.title || "",
    type: entry.type || "",
    claims: summarizeClaims(entry.claims || [])
  };
}

function normalizeStatus(status = "") {
  const value = String(status || "").trim().toLowerCase();
  if (["accepted", "verified", "single"].includes(value)) return "accepted";
  if (["conflicted", "conflict"].includes(value)) return "conflicted";
  if (["rejected", "blocked"].includes(value)) return "rejected";
  return "pending";
}

function increment(map, key) {
  const normalized = String(key || "unknown").trim() || "unknown";
  map[normalized] = (map[normalized] || 0) + 1;
}

module.exports = {
  summarizeClaims,
  summarizeEntryClaims
};
