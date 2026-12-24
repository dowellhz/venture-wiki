"use strict";

const { Result } = require("../shared/result.js");
const {
  createEntityAlias,
  createEntityExternalIdentifier,
  createEntityIdentity
} = require("./entity-identity.js");
const {
  collectEntityExternalIdentifiers
} = require("./entity-external-identifier-service.js");

function createEntryIdentityProjectionService({
  readEntry,
  registerIdentity,
  projectPersonCompanyRelationships = null,
  now = () => new Date().toISOString()
} = {}) {
  if (typeof readEntry !== "function") throw new Error("readEntry is required");
  if (typeof registerIdentity !== "function") throw new Error("registerIdentity is required");

  async function projectPublishedEntry({ entryId } = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId required");
    const entry = await readEntry(id);
    return projectEntryIdentity(entry);
  }

  async function projectEntryIdentity(entry = {}) {
    if (!entry || !["公司", "人物"].includes(entry.type)) {
      return Result.ok({ skipped: true, reason: "identity projection not applicable" });
    }
    const id = String(entry.id || "").trim();
    if (!id) return Result.fail("entry identity requires id");
    const entityType = entry.type === "公司" ? "company" : "person";
    const scopeKey = entityType === "company" ? `cn:entry:${id}` : `resource:${id}`;
    const identity = createEntityIdentity({
      entityType,
      name: entry.title,
      scopeKey,
      canonicalResourceType: "wiki_entry",
      canonicalResourceId: id,
      data: { status: entry.status || "", entryRevision: Number(entry.entryRevision || 0) },
      now: now()
    });
    const aliases = collectAliases(entry).map((alias) => createEntityAlias({
      identityId: identity.identityId,
      entityType,
      alias,
      scopeKey,
      locale: /[\u3400-\u9fff]/u.test(alias) ? "zh-CN" : "",
      sourceType: "published_entry",
      confidence: alias === entry.title ? 1 : 0.9,
      evidence: { entryId: id, entryRevision: Number(entry.entryRevision || 0) }
    }));
    const identifiers = collectEntityExternalIdentifiers(entry, entityType).map((identifier) => (
      createEntityExternalIdentifier({
        identityId: identity.identityId,
        entityType,
        identifierType: identifier.type,
        identifierValue: identifier.value,
        scopeKey: identifier.scopeKey,
        confidence: 1,
        evidence: { entryId: id, entryRevision: Number(entry.entryRevision || 0) }
      })
    ));
    const registration = await registerIdentity({ identity, aliases, identifiers });
    if (!registration?.ok || entityType !== "person" || typeof projectPersonCompanyRelationships !== "function") {
      return registration;
    }
    const relationshipProjection = await projectPersonCompanyRelationships({
      entry,
      personIdentityId: registration.identityId || identity.identityId
    });
    if (!relationshipProjection?.ok) return relationshipProjection;
    return Result.ok({ ...registration, relationshipProjection });
  }

  return Object.freeze({ projectEntryIdentity, projectPublishedEntry });
}

function collectAliases(entry = {}) {
  return Array.from(new Set([
    entry.title,
    ...(entry.aliases || []),
    ...(entry.companyAliases || []),
    ...(entry.personProfile?.aliases || [])
  ].map((value) => String(value || "").trim()).filter(Boolean)));
}

module.exports = {
  collectAliases,
  createEntryIdentityProjectionService
};
