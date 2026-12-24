const { cleanUsCompanyOptionalValue } = require("./profile-core-sections.js");

function buildUsCompanyFieldEvidence(company = {}, sources = []) {
  const fieldRows = Array.isArray(company.fieldConfidence) ? company.fieldConfidence : [];
  const evidenceRows = Array.isArray(company.sourceEvidence) ? company.sourceEvidence : [];
  const sourceList = Array.isArray(sources) ? sources : [];
  const rows = fieldRows.length ? fieldRows : evidenceRows.map((item) => ({
    field: item.field,
    label: fieldLabel(item.field),
    value: item.value,
    evidenceCount: item.sourceUrl ? 1 : 0,
    sourceUrl: item.sourceUrl,
    sourceTitle: item.sourceTitle,
    confidence: item.sourceStrength || ""
  }));
  const fieldEvidence = rows.map((item) => {
    const valuePreview = cleanUsCompanyOptionalValue(Array.isArray(item.value) ? item.value.join("、") : (item.value || ""));
    return {
      fieldKey: item.field || item.label || "",
      fieldLabel: item.label || fieldLabel(item.field) || item.field || "",
      valuePreview,
      status: Number(item.evidenceCount || 0) >= 2 ? "verified" : (item.sourceUrl ? "single" : "weak"),
      confidence: item.confidence || "",
      sources: item.sourceUrl && valuePreview ? [{
        sourceId: sourceIdFromUrl(sourceList, item.sourceUrl),
        sourceTitle: item.sourceTitle || item.sourceUrl,
        sourcePath: item.sourceUrl,
        claim: valuePreview
      }] : []
    };
  }).filter((item) => item.valuePreview || item.sources.length);
  return mergeUsCompanyFieldEvidence(fieldEvidence);
}

function mergeUsCompanyFieldEvidence(primary = [], sourceRows = []) {
  const next = [];
  const indexByField = new Map();
  for (const item of [...(Array.isArray(primary) ? primary : []), ...(Array.isArray(sourceRows) ? sourceRows : [])]) {
    if (!item || typeof item !== "object") continue;
    const source = Array.isArray(item?.sources) ? item.sources[0] : null;
    if (!item.fieldKey && !source?.sourceId && !source?.sourcePath && !item.valuePreview) continue;
    const fieldKey = String(item.fieldKey || item.fieldLabel || "");
    if (!indexByField.has(fieldKey)) {
      indexByField.set(fieldKey, next.length);
      next.push({ ...item, sources: dedupeEvidenceSources(item.sources) });
      continue;
    }
    const index = indexByField.get(fieldKey);
    const current = next[index];
    const sources = dedupeEvidenceSources([...(current.sources || []), ...(item.sources || [])]);
    const merged = {
      ...current,
      ...item,
      valuePreview: item.valuePreview || current.valuePreview || "",
      sources
    };
    if (current.status || item.status) merged.status = strongerEvidenceStatus(current.status, item.status, sources);
    if (current.confidence !== undefined || item.confidence !== undefined) {
      merged.confidence = Math.max(Number(current.confidence || 0), Number(item.confidence || 0));
    }
    if (current.reasons || item.reasons) merged.reasons = Array.from(new Set([...(current.reasons || []), ...(item.reasons || [])]));
    if (current.conflicts || item.conflicts) merged.conflicts = [...(current.conflicts || []), ...(item.conflicts || [])];
    next[index] = merged;
  }
  return next;
}

function dedupeEvidenceSources(sources = []) {
  const seen = new Set();
  return (Array.isArray(sources) ? sources : []).filter((source) => {
    const key = `${source?.sourceId || ""}|${source?.url || source?.sourcePath || ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return Boolean(source?.sourceId || source?.url || source?.sourcePath);
  });
}

function strongerEvidenceStatus(left = "", right = "") {
  if (left === "conflict" || right === "conflict") return "conflict";
  const rank = { weak: 0, pending: 1, single: 2, verified: 3 };
  const selected = (rank[right] || 0) > (rank[left] || 0) ? right : left;
  return selected || "weak";
}

function sourceIdFromUrl(sources = [], url = "") {
  return sources.find((source) => source.url === url)?.id || "";
}

function fieldLabel(field = "") {
  return {
    website: "官网",
    fundingAmount: "融资金额",
    fundingRound: "融资轮次",
    investors: "投资方",
    shareholders: "股东",
    headquartersText: "总部",
    founders: "创始团队"
  }[field] || field || "";
}

module.exports = {
  buildUsCompanyFieldEvidence,
  mergeUsCompanyFieldEvidence
};
