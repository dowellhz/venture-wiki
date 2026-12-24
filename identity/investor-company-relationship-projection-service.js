"use strict";

const { Result } = require("../shared/result.js");
const { createEntityAlias, createEntityIdentity } = require("./entity-identity.js");
const { createEntityRelationship } = require("./entity-relationship.js");
const {
  resolveProjectionEligibleEquityInvestors
} = require("../us-company/funding/funding-equity-investor-projection-service.js");

function createInvestorCompanyRelationshipProjectionService({
  readFundingBundle,
  findIdentityByResource,
  registerIdentity,
  listRelationships,
  upsertRelationship,
  revokeRelationship,
  now = () => new Date().toISOString()
} = {}) {
  for (const [name, value] of Object.entries({
    readFundingBundle,
    findIdentityByResource,
    registerIdentity,
    listRelationships,
    upsertRelationship,
    revokeRelationship
  })) {
    if (typeof value !== "function") throw new Error(`${name} is required`);
  }

  async function projectUsCompanyFundingRelationships({ companyId } = {}) {
    const id = String(companyId || "").trim();
    if (!id) return Result.fail("companyId required");
    const [bundle, companyIdentity] = await Promise.all([
      readFundingBundle(id),
      findIdentityByResource({
        entityType: "company",
        canonicalResourceType: "us_company",
        canonicalResourceId: id
      })
    ]);
    if (!bundle?.projection) return Result.ok({ skipped: true, reason: "funding projection unavailable" });
    if (!companyIdentity?.identityId) {
      return Result.fail("published company identity unavailable", {
        code: "INVESTOR_RELATIONSHIP_COMPANY_IDENTITY_UNAVAILABLE",
        companyId: id,
        contentRetained: true
      });
    }
    const sourceRevision = resolveSourceRevision(bundle.projection);
    if (!sourceRevision) {
      return Result.fail("funding projection source revision required", {
        code: "INVESTOR_RELATIONSHIP_SOURCE_REVISION_REQUIRED",
        companyId: id,
        contentRetained: true
      });
    }
    const current = (await listRelationships({
      identityId: companyIdentity.identityId,
      direction: "object",
      status: "active",
      limit: 500
    })).filter((item) => item.predicate === "invested_in" && item.evidence?.companyId === id);
    const currentByResourceId = new Map(current.map((item) => [item.data?.investorEntityId, item]));
    const desiredIds = new Set();
    const projected = [];
    const pending = [];
    for (const investor of collectEligibleInvestors(bundle.canonicalEvents)) {
      const entityType = mapInvestorEntityType(investor.entityType);
      if (!entityType || investor.typeConflict) {
        pending.push({ investorEntityId: investor.id, reason: "investor type unresolved" });
        continue;
      }
      const identity = createEntityIdentity({
        entityType,
        name: investor.name,
        scopeKey: `resource:investor:${investor.id}`,
        canonicalResourceType: "investor_entity",
        canonicalResourceId: investor.id,
        data: { investorEntityId: investor.id, entityType: investor.entityType },
        now: now()
      });
      const registration = await registerIdentity({
        identity,
        aliases: [createEntityAlias({
          identityId: identity.identityId,
          entityType,
          alias: investor.name,
          scopeKey: identity.scopeKey,
          sourceType: "funding_projection",
          confidence: 1,
          evidence: { companyId: id, eventIds: investor.eventIds }
        })],
        identifiers: []
      });
      if (!registration?.ok) {
        return Result.fail(registration?.error || "investor identity registration failed", {
          code: registration?.code || "INVESTOR_IDENTITY_REGISTRATION_FAILED",
          pending,
          contentRetained: true
        });
      }
      const existing = currentByResourceId.get(investor.id);
      const relationship = createEntityRelationship({
        subjectIdentityId: registration.identityId || identity.identityId,
        predicate: "invested_in",
        objectIdentityId: companyIdentity.identityId,
        scopeKey: "equity_financing",
        sourceRevision,
        confidence: investor.confidence,
        evidence: {
          companyId: id,
          investorEntityId: investor.id,
          eventIds: investor.eventIds,
          sourceIds: investor.sourceIds
        },
        data: {
          investorEntityId: investor.id,
          investorEntityType: investor.entityType,
          rounds: investor.rounds
        },
        now: now()
      });
      const value = existing ? { ...relationship, relationshipId: existing.relationshipId } : relationship;
      desiredIds.add(value.relationshipId);
      const result = await upsertRelationship({
        relationship: value,
        expectedRevision: Number(existing?.revision || 0),
        actor: "funding-identity-projector",
        reason: "canonical overseas funding investor relationship"
      });
      projected.push(result);
      if (!result?.ok) {
        return Result.fail(result?.error || "investor relationship projection failed", {
          code: result?.code || "INVESTOR_RELATIONSHIP_PROJECTION_FAILED",
          projected,
          pending,
          contentRetained: true
        });
      }
    }
    const revoked = [];
    if (!pending.length) {
      for (const relationship of current) {
        if (desiredIds.has(relationship.relationshipId)) continue;
        const result = await revokeRelationship({
          relationshipId: relationship.relationshipId,
          expectedRevision: relationship.revision,
          actor: "funding-identity-projector",
          reason: "investor removed from canonical funding snapshot"
        });
        revoked.push(result);
        if (!result?.ok) return Result.fail(result.error || "investor relationship revocation failed", {
          code: result.code || "INVESTOR_RELATIONSHIP_PROJECTION_FAILED",
          projected,
          pending,
          revoked,
          contentRetained: true
        });
      }
    }
    return Result.ok({
      projected: projected.filter((item) => item?.ok && !item.idempotent).length,
      idempotent: projected.filter((item) => item?.idempotent).length,
      revoked: revoked.filter((item) => item?.ok && !item.idempotent).length,
      pending
    });
  }

  return Object.freeze({ projectUsCompanyFundingRelationships });
}

function collectEligibleInvestors(events = []) {
  const byId = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    const projection = resolveProjectionEligibleEquityInvestors(event);
    if (!projection.projectionEligible) continue;
    for (const item of projection.investors) {
      const id = String(item?.id || "").trim();
      const name = String(item?.name || "").trim();
      if (!id || !name) continue;
      const current = byId.get(id) || {
        id, name, entityType: item.entityType || "unknown", typeConflict: Boolean(item.typeConflict),
        confidence: null, eventIds: [], sourceIds: [], rounds: []
      };
      current.typeConflict ||= Boolean(item.typeConflict);
      if (current.entityType !== (item.entityType || "unknown")) current.typeConflict = true;
      current.confidence = maxConfidence(current.confidence, item.confidence, projection.fieldEvidence?.confidence);
      current.eventIds = unique([...current.eventIds, event.id]);
      current.sourceIds = unique([
        ...current.sourceIds,
        ...(event.sourceIds || []),
        ...(projection.fieldEvidence?.sourceIds || [])
      ]);
      current.rounds = unique([...current.rounds, event.round]);
      byId.set(id, current);
    }
  }
  return [...byId.values()].sort((left, right) => left.id.localeCompare(right.id));
}

function mapInvestorEntityType(value) {
  if (value === "organization") return "organization";
  if (value === "person") return "person";
  return "";
}

function resolveSourceRevision(projection = {}) {
  const revision = String(projection.sourceRevision || projection.sourceHash || "").trim();
  return revision ? `funding:${revision}` : "";
}

function maxConfidence(...values) {
  const valid = values.map(Number).filter((value) => Number.isFinite(value) && value >= 0 && value <= 1);
  return valid.length ? Math.max(...valid) : null;
}

function unique(values = []) {
  return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
}

module.exports = {
  collectEligibleInvestors,
  createInvestorCompanyRelationshipProjectionService,
  mapInvestorEntityType
};
