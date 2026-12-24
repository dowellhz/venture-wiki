"use strict";

const {
  buildCompanyIdentityProfile
} = require("../../shared-company/company-identity-profile.js");

const VERIFIED_ANCHOR_STATUS = "verified";

function createCompanyResearchIdentityContextService() {
  function buildIdentityContext({
    companyName = "",
    material = {},
    existingEntry = null
  } = {}) {
    const record = mergeIdentityRecord(companyName, material, existingEntry);
    const identity = buildCompanyIdentityProfile(record);
    const supplied = [
      ...normalizeAnchors(material.researchIdentityContext?.anchors),
      ...normalizeAnchors(material.identityAnchors),
      ...normalizeNamedAnchors(material.businessKeywords, "business"),
      ...normalizeNamedAnchors(material.productKeywords, "product"),
      ...normalizeNamedAnchors(material.verifiedPeople, "person"),
      ...normalizeNamedAnchors(material.verifiedProducts, "product"),
      ...normalizeExistingBusinessAnchors(existingEntry || material.existingEntry)
    ];
    const anchors = dedupeAnchors([
      identity.canonicalName
        ? companyAnchor(identity.canonicalName, "canonical_name")
        : null,
      ...identity.aliases.map((value) => companyAnchor(value, "alias")),
      identity.domain
        ? verifiedAnchor(identity.domain, "official_domain", {
            sourceUrl: identity.website || `https://${identity.domain}`,
            evidenceQuote: identity.domain
          })
        : null,
      ...supplied
    ].filter(Boolean));
    return {
      schemaVersion: 1,
      canonicalName: identity.canonicalName || clean(companyName),
      aliases: identity.aliases,
      officialDomain: identity.domain,
      geography: clean(
        material.geography
        || material.headquarters
        || existingEntry?.companyIdentity?.headquarters
      ),
      language: clean(material.language || material.locale),
      ambiguousEnglishName: isAmbiguousEnglishName(identity.canonicalName || companyName),
      anchors,
      verifiedBusinessAnchors: anchors.filter((anchor) => (
        anchor.status === VERIFIED_ANCHOR_STATUS
        && ["business", "product"].includes(anchor.kind)
      ))
    };
  }

  return { buildIdentityContext };
}

function mergeIdentityRecord(companyName, material, existingEntry) {
  return {
    ...(existingEntry || {}),
    ...material,
    title: clean(material.companyName || companyName || existingEntry?.title),
    companyAliases: material.companyAliases
      || material.aliases
      || existingEntry?.companyAliases
      || existingEntry?.aliases
      || []
  };
}

function normalizeExistingBusinessAnchors(existingEntry = null) {
  if (!existingEntry || existingEntry.status !== "已发布") return [];
  const business = existingEntry.companyProfile?.business || {};
  const candidates = [
    { field: business.coreBusiness, kind: "business" },
    { field: business.introduction, kind: "business" },
    { field: business.products, kind: "product" }
  ];
  for (const candidate of candidates) {
    const field = candidate.field;
    const confidence = Number(field?.confidence || 0);
    const sourceRef = (Array.isArray(field?.sourceRefs) ? field.sourceRefs : [])
      .find((item) => clean(item?.url) && clean(item?.quote));
    if (!clean(field?.value) || confidence < 0.5 || !sourceRef) continue;
    return [verifiedAnchor(compactAnchorValue(field.value, existingEntry.title), candidate.kind, {
      sourceUrl: sourceRef.url,
      evidenceQuote: sourceRef.quote
    })];
  }
  return [];
}

function compactAnchorValue(value = "", companyName = "") {
  let text = clean(value).replace(/[“”"'‘’]+/g, " ");
  const name = clean(companyName);
  if (name && text.toLowerCase().startsWith(name.toLowerCase())) {
    text = clean(text.slice(name.length));
  }
  for (const prefix of ["是一家", "是一间", "is a ", "is an "]) {
    if (!text.toLowerCase().startsWith(prefix.toLowerCase())) continue;
    text = clean(text.slice(prefix.length));
    break;
  }
  const sentence = clean(text.split(/[。！？!?]/)[0]);
  return sentence.slice(0, 60).trim();
}

function normalizeNamedAnchors(values, kind) {
  return (Array.isArray(values) ? values : [])
    .map((item) => (
      item && typeof item === "object"
        ? normalizeAnchor({ kind, ...item })
        : normalizeAnchor({ value: item, kind, status: "hypothesis" })
    ))
    .filter(Boolean);
}

function normalizeAnchors(values) {
  return (Array.isArray(values) ? values : [])
    .map(normalizeAnchor)
    .filter(Boolean);
}

function normalizeAnchor(anchor = {}) {
  const value = clean(anchor.value || anchor.term || anchor.name);
  if (!value) return null;
  const status = normalizeStatus(anchor.status);
  return {
    value,
    kind: clean(anchor.kind || anchor.type || "business"),
    status,
    sourceUrl: clean(anchor.sourceUrl || anchor.url),
    evidenceQuote: clean(anchor.evidenceQuote || anchor.quote)
  };
}

function companyAnchor(value, kind) {
  return {
    value: clean(value),
    kind,
    status: "company",
    sourceUrl: "",
    evidenceQuote: ""
  };
}

function verifiedAnchor(value, kind, provenance = {}) {
  return {
    value: clean(value),
    kind,
    status: VERIFIED_ANCHOR_STATUS,
    sourceUrl: clean(provenance.sourceUrl),
    evidenceQuote: clean(provenance.evidenceQuote)
  };
}

function normalizeStatus(value) {
  const status = clean(value).toLowerCase();
  return ["company", "generic", "verified", "hypothesis", "conflicted"].includes(status)
    ? status
    : "hypothesis";
}

function dedupeAnchors(values = []) {
  const byKey = new Map();
  for (const anchor of values) {
    const key = `${anchor.kind}:${anchor.value}`.toLowerCase();
    const previous = byKey.get(key);
    if (!previous || anchorRank(anchor.status) > anchorRank(previous.status)) {
      byKey.set(key, anchor);
    }
  }
  return Array.from(byKey.values());
}

function anchorRank(status) {
  return { verified: 5, company: 4, generic: 3, conflicted: 2, hypothesis: 1 }[status] || 0;
}

function isAmbiguousEnglishName(value = "") {
  const name = clean(value);
  return /^[a-z][a-z0-9.-]{1,24}$/i.test(name);
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  VERIFIED_ANCHOR_STATUS,
  createCompanyResearchIdentityContextService,
  isAmbiguousEnglishName,
  normalizeExistingBusinessAnchors,
  normalizeAnchor
};
