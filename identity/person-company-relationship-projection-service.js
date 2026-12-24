"use strict";

const { Result } = require("../shared/result.js");
const { createEntityRelationship } = require("./entity-relationship.js");

function createPersonCompanyRelationshipProjectionService({
  findIdentityByResource,
  listRelationships,
  upsertRelationship,
  revokeRelationship,
  now = () => new Date().toISOString()
} = {}) {
  if (typeof findIdentityByResource !== "function") throw new Error("findIdentityByResource is required");
  if (typeof listRelationships !== "function") throw new Error("listRelationships is required");
  if (typeof upsertRelationship !== "function") throw new Error("upsertRelationship is required");
  if (typeof revokeRelationship !== "function") throw new Error("revokeRelationship is required");

  async function projectPersonCompanyRelationships({ entry, personIdentityId } = {}) {
    if (entry?.type !== "人物") return Result.ok({ skipped: true, reason: "person relationship projection not applicable" });
    const subjectIdentityId = String(personIdentityId || "").trim();
    if (!subjectIdentityId) return Result.fail("personIdentityId required");
    const sourceRevision = `entry:${Number(entry.entryRevision || 0)}`;
    const current = await listRelationships({
      identityId: subjectIdentityId,
      direction: "subject",
      status: "active",
      limit: 500
    });
    const currentByFact = new Map((current || []).map((item) => [relationshipFactKey(item), item]));
    const currentById = new Map((current || []).map((item) => [item.relationshipId, item]));
    const results = [];
    const pending = [];
    const desiredRelationshipIds = new Set();
    for (const relation of collectStructuredCompanyRelations(entry)) {
      const companyIdentity = await findIdentityByResource({
        entityType: "company",
        canonicalResourceType: "wiki_entry",
        canonicalResourceId: relation.companyEntryId
      });
      if (!companyIdentity?.identityId) {
        pending.push({ companyEntryId: relation.companyEntryId, reason: "company identity unavailable" });
        continue;
      }
      const relationship = createEntityRelationship({
        subjectIdentityId,
        predicate: mapPredicate(relation.relationType),
        objectIdentityId: companyIdentity.identityId,
        scopeKey: String(relation.relationType || "employment"),
        sourceRevision,
        confidence: relation.confidence,
        evidence: {
          entryId: entry.id,
          entryRevision: Number(entry.entryRevision || 0),
          sourceIds: uniqueStrings(relation.sourceIds)
        },
        data: {
          role: String(relation.role || ""),
          relationType: String(relation.relationType || "")
        },
        now: now()
      });
      const existing = currentByFact.get(relationshipFactKey(relationship))
        || currentById.get(relationship.relationshipId);
      const relationshipToWrite = existing
        ? { ...relationship, relationshipId: existing.relationshipId }
        : relationship;
      desiredRelationshipIds.add(relationshipToWrite.relationshipId);
      if (isNewerEntryRevision(existing?.sourceRevision, sourceRevision)) {
        results.push({ relationshipId: relationshipToWrite.relationshipId, skipped: true, reason: "stale source revision" });
        continue;
      }
      const result = await upsertRelationship({
        relationship: relationshipToWrite,
        expectedRevision: Number(existing?.revision || 0),
        actor: "entry-identity-projector",
        reason: "published person company relationship"
      });
      results.push(result);
      if (!result?.ok) {
        return Result.fail(result?.error || "relationship projection failed", {
          code: result?.code || "IDENTITY_RELATIONSHIP_PROJECTION_FAILED",
          results,
          pending,
          contentRetained: true
        });
      }
    }
    const revoked = [];
    if (!pending.length) {
      for (const existing of current || []) {
        if (existing?.evidence?.entryId !== entry.id) continue;
        if (desiredRelationshipIds.has(existing.relationshipId)) continue;
        if (isNewerEntryRevision(existing.sourceRevision, sourceRevision)) continue;
        const result = await revokeRelationship({
          relationshipId: existing.relationshipId,
          expectedRevision: existing.revision,
          actor: "entry-identity-projector",
          reason: "relationship removed from published person snapshot"
        });
        revoked.push(result);
        if (!result?.ok) {
          return Result.fail(result?.error || "relationship revocation failed", {
            code: result?.code || "IDENTITY_RELATIONSHIP_PROJECTION_FAILED",
            results,
            revoked,
            pending,
            contentRetained: true
          });
        }
      }
    }
    return Result.ok({
      projected: results.filter((item) => item?.ok && !item.idempotent).length,
      idempotent: results.filter((item) => item?.idempotent).length,
      staleSkipped: results.filter((item) => item?.skipped).length,
      pending,
      revoked: revoked.filter((item) => item?.ok && !item.idempotent).length,
      results
    });
  }

  return Object.freeze({ projectPersonCompanyRelationships });
}

function collectStructuredCompanyRelations(entry = {}) {
  const byKey = new Map();
  for (const relation of entry.personProfile?.companyRelations || []) {
    const companyEntryId = String(relation?.companyEntryId || relation?.companyId || "").trim();
    if (!companyEntryId) continue;
    const normalized = { ...relation, companyEntryId };
    const key = [companyEntryId, mapPredicate(relation.relationType), String(relation.relationType || "employment")].join(":");
    if (!byKey.has(key)) byKey.set(key, normalized);
  }
  return Array.from(byKey.values());
}

function mapPredicate(relationType) {
  const type = String(relationType || "").trim().toLowerCase();
  if (type === "founder" || type === "co_founder") return "founded";
  if (type === "board_member") return "board_member_of";
  return "works_at";
}

function isNewerEntryRevision(current, incoming) {
  const currentRevision = parseEntryRevision(current);
  const incomingRevision = parseEntryRevision(incoming);
  return currentRevision !== null && incomingRevision !== null && currentRevision > incomingRevision;
}

function relationshipFactKey(relationship = {}) {
  return [
    String(relationship.predicate || ""),
    String(relationship.objectIdentityId || ""),
    String(relationship.scopeKey || "")
  ].join(":");
}

function parseEntryRevision(value) {
  const match = /^entry:(\d+)$/.exec(String(value || ""));
  return match ? Number(match[1]) : null;
}

function uniqueStrings(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean)));
}

module.exports = {
  collectStructuredCompanyRelations,
  createPersonCompanyRelationshipProjectionService,
  mapPredicate
};
