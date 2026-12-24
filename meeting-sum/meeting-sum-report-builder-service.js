"use strict";

const {
  buildMeetingSumReportId,
  emptyReportSections,
  isReportItemCompositionAllowed,
  normalizeReportSections
} = require("./meeting-sum-contract.js");

const SNAPSHOT_DOMAINS = Object.freeze([
  "positioning",
  "products",
  "technology",
  "customers",
  "businessModel",
  "operations",
  "funding",
  "risks"
]);

function createMeetingSumReportBuilderService({
  now = () => new Date().toISOString()
} = {}) {
  function build({
    request = {},
    document = {},
    identity = {},
    evidence = {},
    verification = {},
    synthesizedSections = null,
    materialDigest = {},
    researchTrace = {}
  } = {}) {
    const claims = verification.claims || evidence.claims || [];
    const claimById = new Map(claims.map((claim) => [claim.id, claim]));
    const generated = synthesizedSections
      ? sanitizeSections(synthesizedSections, claimById)
      : emptyReportSections();
    const deterministic = buildDeterministicSections(claims, verification.conflicts);
    const sections = mergeSections(generated, deterministic);
    if (!sections.snapshot.length) sections.snapshot = buildSnapshot(sections);
    return {
      schemaVersion: 1,
      id: buildMeetingSumReportId({ request, identity, document }),
      requestId: request.requestId,
      status: "processing",
      companyName: identity.canonicalName,
      identity,
      meetingAt: request.meetingAt || "",
      generatedAt: now(),
      sourceDocument: {
        id: document.id,
        filename: document.filename,
        sha256: document.sha256,
        engine: document.engine,
        pageCount: document.pageCount
      },
      sections,
      materialDigest: normalizeMaterialDigest(materialDigest, document),
      sectionNotes: buildSectionNotes(sections, claims, evidence.sources),
      claims,
      sources: evidence.sources || [],
      sourceIds: evidence.sourceIds || [],
      coverage: evidence.coverage || [],
      conflicts: verification.conflicts || [],
      verificationFindings: verification.findings || [],
      researchTrace: {
        queryCount: Number(researchTrace.queryCount || 0),
        sourceCount: Number((evidence.sources || []).length),
        rejectedSourceIds: evidence.rejectedSourceIds || [],
        withheldSourceIds: evidence.withheldSourceIds || [],
        attempts: researchTrace.attempts || [],
        failures: researchTrace.failures || [],
        materialExtraction: {
          attemptedBatches: Number(researchTrace.materialExtraction?.attemptedBatches || 0),
          completedBatches: Number(researchTrace.materialExtraction?.completedBatches || 0),
          failures: researchTrace.materialExtraction?.failures || []
        },
        materialDigest: {
          attemptedBatches: Number(researchTrace.materialDigest?.attemptedBatches || 0),
          completedBatches: Number(researchTrace.materialDigest?.completedBatches || 0),
          auditedBatches: Number(researchTrace.materialDigest?.auditedBatches || 0),
          failures: researchTrace.materialDigest?.failures || []
        },
        agentic: {
          enabled: Boolean(researchTrace.agentic?.enabled),
          threadId: String(researchTrace.agentic?.threadId || ""),
          discoveredSourceCount: Number(researchTrace.agentic?.discoveredSourceCount || 0),
          hydratedSourceCount: Number(researchTrace.agentic?.hydratedSourceCount || 0),
          completion: researchTrace.agentic?.completion || {}
        }
      }
    };
  }

  return { build };
}

function normalizeMaterialDigest(value = {}, document = {}) {
  const items = (Array.isArray(value.items) ? value.items : []).map((item) => ({
    id: String(item?.id || ""),
    page: Number(item?.page || 0),
    topic: String(item?.topic || "").trim(),
    kind: String(item?.kind || "discussion"),
    speaker: String(item?.speaker || "").trim(),
    text: String(item?.text || "").trim(),
    sourceRef: String(item?.sourceRef || document.id || ""),
    fallback: Boolean(item?.fallback),
    observedAt: String(item?.observedAt || "")
  })).filter((item) => item.id && item.page > 0 && item.text);
  const expectedPages = uniquePositiveIntegers(value.coverage?.expectedPages);
  const coveredPages = uniquePositiveIntegers(value.coverage?.coveredPages);
  return {
    items,
    coverage: {
      expectedPages,
      coveredPages,
      missingPages: uniquePositiveIntegers(value.coverage?.missingPages),
      fallbackPages: uniquePositiveIntegers(value.coverage?.fallbackPages),
      ratio: expectedPages.length ? coveredPages.length / expectedPages.length : 0
    }
  };
}

function uniquePositiveIntegers(values) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => Number(value || 0))
    .filter((value) => Number.isInteger(value) && value > 0))]
    .sort((left, right) => left - right);
}

function buildDeterministicSections(claims = [], conflicts = []) {
  const sections = emptyReportSections();
  for (const claim of claims) {
    const domain = sections[claim.domain] ? claim.domain : "risks";
    if (claim.verificationStatus === "conflicted" || claim.claimType === "conflict") continue;
    sections[domain].push({
      text: displayClaimText(claim),
      claimIds: [claim.id],
      kind: claim.claimType === "analysis" ? "analysis" : "fact"
    });
  }
  for (const conflict of conflicts || []) {
    sections.risks.push({
      text: conflictDisplayText(conflict, claims),
      claimIds: conflict.claimIds || [],
      kind: "conflict"
    });
  }
  return dedupeSections(sections);
}

function sanitizeSections(value, claimById) {
  const sections = normalizeReportSections(value);
  return Object.fromEntries(Object.entries(sections).map(([key, items]) => [
    key,
    items.map((item) => {
      const claimIds = item.claimIds.filter((id) => claimById.has(id));
      const supportingClaims = claimIds.map((id) => claimById.get(id));
      if (!claimIds.length) return null;
      if (!isReportItemCompositionAllowed(key, { ...item, claimIds }, claimById)) return null;
      if (item.kind === "fact" && supportingClaims.some((claim) => claim.claimType === "analysis")) return null;
      if (item.kind !== "conflict" && supportingClaims.some((claim) => claim.verificationStatus === "conflicted")) {
        return null;
      }
      return {
        text: labelSynthesizedItem(item.text, supportingClaims, item.kind),
        claimIds,
        kind: item.kind
      };
    }).filter(Boolean)
  ]));
}

function mergeSections(preferred, fallback) {
  const result = emptyReportSections();
  for (const key of Object.keys(result)) {
    const preferredItems = preferred[key] || [];
    const usedClaimIds = new Set(preferredItems.flatMap((item) => item.claimIds));
    result[key] = [
      ...preferredItems,
      ...(fallback[key] || []).filter((item) => item.claimIds.every((id) => !usedClaimIds.has(id)))
    ];
  }
  return dedupeSections(result);
}

function buildSnapshot(sections) {
  return SNAPSHOT_DOMAINS.flatMap((domain) => (sections[domain] || []).slice(0, 1)).slice(0, 8);
}

function displayClaimText(claim = {}) {
  const text = String(claim.text || "").trim();
  if (!text) return "";
  return stripReportingPrefix(text);
}

function labelSynthesizedItem(text, _claims, kind) {
  const normalized = String(text || "").trim();
  if (!normalized || kind !== "fact") return normalized;
  return stripReportingPrefix(normalized);
}

function buildSectionNotes(sections = {}, claims = [], sources = []) {
  const claimById = new Map(claims.map((claim) => [claim.id, claim]));
  const sourceById = new Map(sources.map((source) => [source.id, source]));
  return Object.fromEntries(Object.entries(sections).flatMap(([key, items]) => {
    const claimsForSection = (items || []).flatMap((item) => item.claimIds || [])
      .map((id) => claimById.get(id))
      .filter((claim) => ["unverified", "source_consistent"].includes(claim?.verificationStatus));
    if (!claimsForSection.length) return [];
    const sourceTypes = new Set(claimsForSection.flatMap((claim) => claim.sourceRefs || [])
      .map((id) => sourceById.get(id)?.sourceType)
      .filter(Boolean));
    if (sourceTypes.has("user_pdf")) {
      return [[key, "来源说明：本节部分信息来自上传材料，尚未获得独立核实；具体来源见条目引用。"]];
    }
    if (sourceTypes.has("company_official") || sourceTypes.has("management_statement")) {
      return [[key, "来源说明：本节部分信息来自公司相关来源，尚无独立来源交叉确认。"]];
    }
    return [[key, "来源说明：本节部分信息仅获单一来源支持，尚未完成交叉核实。"]];
  }));
}

function conflictDisplayText(conflict = {}, claims = []) {
  const claimById = new Map(claims.map((claim) => [claim.id, claim]));
  const values = (conflict.claimIds || []).map((id) => claimById.get(id))
    .filter(Boolean)
    .map((claim) => claim.text);
  return [
    conflict.metric ? `${conflict.metric}存在来源冲突` : "数据存在来源冲突",
    ...values
  ].join("；");
}

function stripReportingPrefix(value) {
  return String(value || "").replace(/^(?:公司|管理层|材料|会议纪要)(?:方面)?(?:称|表示|披露)[：:，,\s]*/u, "");
}

function dedupeSections(sections) {
  return Object.fromEntries(Object.entries(sections).map(([key, items]) => [
    key,
    [...new Map(items.filter((item) => item.text).map((item) => [
      `${item.kind}:${item.text}`,
      item
    ])).values()]
  ]));
}

module.exports = {
  SNAPSHOT_DOMAINS,
  buildDeterministicSections,
  buildSectionNotes,
  createMeetingSumReportBuilderService,
  displayClaimText,
  normalizeMaterialDigest,
  sanitizeSections
};
