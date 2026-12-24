"use strict";

const { defineApplicationModule } = require("../core/application-module.js");
const {
  createEntityPreflightResolutionService
} = require("./entity-preflight-resolution-service.js");
const {
  createUsCompanyIdentityProjectionService
} = require("./us-company-identity-projection-service.js");
const {
  createInvestorCompanyRelationshipProjectionService
} = require("./investor-company-relationship-projection-service.js");

const ENTITY_IDENTITY_MODULE_CAPABILITIES = Object.freeze({
  CANDIDATE_ASSESSOR: "entity-identity.candidate-assessor",
  REPOSITORY: "entity-identity.repository",
  SERVICE: "entity-identity.service"
});

function createEntityIdentityModule() {
  const capability = ENTITY_IDENTITY_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "entity-identity",
    version: "1",
    requires: [capability.REPOSITORY],
    optional: [capability.CANDIDATE_ASSESSOR],
    provides: [capability.SERVICE],
    contracts: [
      { kind: "command", name: "identity.register", version: 1, role: "handles" },
      { kind: "command", name: "identity.resolve-before-create", version: 1, role: "handles" },
      { kind: "command", name: "identity.split-redirect", version: 1, role: "handles" },
      { kind: "command", name: "identity.upsert-relationship", version: 1, role: "handles" },
      { kind: "command", name: "identity.revoke-relationship", version: 1, role: "handles" },
      { kind: "command", name: "identity.project-investor-relationships", version: 1, role: "handles" },
      { kind: "query", name: "identity.alias-candidates", version: 1, role: "handles" },
      { kind: "query", name: "identity.identifier-candidates", version: 1, role: "handles" },
      { kind: "query", name: "identity.by-resource", version: 1, role: "handles" },
      { kind: "query", name: "identity.metrics", version: 1, role: "handles" },
      { kind: "query", name: "identity.relationships", version: 1, role: "handles" },
      { kind: "command", name: "identity.record-resolution", version: 1, role: "handles" }
    ],
    create: (context) => {
      const repository = context[capability.REPOSITORY];
      const invokeRepository = (method) => (message) => {
        if (!repository || typeof repository[method] !== "function") {
          throw new Error(`Entity Identity repository method unavailable: ${method}`);
        }
        return repository[method](message);
      };
      const registerIdentity = invokeRepository("registerEntityIdentity");
      const findAliasCandidates = invokeRepository("findEntityAliasCandidates");
      const findIdentifierCandidates = invokeRepository("findEntityIdentifierCandidates");
      const recordResolutionDecision = invokeRepository("recordEntityResolutionDecision");
      const readMetrics = invokeRepository("readEntityIdentityMetrics");
      const splitIdentityRedirect = invokeRepository("splitEntityIdentityRedirect");
      const upsertRelationship = invokeRepository("upsertEntityRelationship");
      const revokeRelationship = invokeRepository("revokeEntityRelationship");
      const listRelationships = invokeRepository("listEntityRelationships");
      const findIdentityByResource = invokeRepository("findEntityIdentityByResource");
      const preflight = createEntityPreflightResolutionService({
        findAliasCandidates,
        findIdentifierCandidates,
        recordResolutionDecision,
        assessCandidates: context[capability.CANDIDATE_ASSESSOR] || null
      });
      const usCompanyProjection = createUsCompanyIdentityProjectionService({
        registerIdentity
      });
      const investorRelationshipProjection = createInvestorCompanyRelationshipProjectionService({
        readFundingBundle: invokeRepository("readUsCompanyFundingBundle"),
        findIdentityByResource,
        registerIdentity,
        listRelationships,
        upsertRelationship,
        revokeRelationship
      });
      const service = Object.freeze({
        registerIdentity,
        findAliasCandidates,
        findIdentifierCandidates,
        readMetrics,
        splitIdentityRedirect,
        upsertRelationship,
        revokeRelationship,
        listRelationships,
        findIdentityByResource,
        recordResolutionDecision,
        resolveBeforeCreate: preflight.resolveBeforeCreate,
        projectPublishedUsCompany: usCompanyProjection.projectPublishedUsCompany,
        projectUsCompanyFundingRelationships:
          investorRelationshipProjection.projectUsCompanyFundingRelationships
      });
      return {
        capabilities: { [capability.SERVICE]: service },
        contractHandlers: [
          { kind: "command", name: "identity.register", version: 1, handler: service.registerIdentity },
          { kind: "command", name: "identity.resolve-before-create", version: 1, handler: service.resolveBeforeCreate },
          { kind: "command", name: "identity.split-redirect", version: 1, handler: service.splitIdentityRedirect },
          { kind: "command", name: "identity.upsert-relationship", version: 1, handler: service.upsertRelationship },
          { kind: "command", name: "identity.revoke-relationship", version: 1, handler: service.revokeRelationship },
          { kind: "command", name: "identity.project-investor-relationships", version: 1,
            handler: service.projectUsCompanyFundingRelationships },
          { kind: "query", name: "identity.alias-candidates", version: 1, handler: service.findAliasCandidates },
          { kind: "query", name: "identity.identifier-candidates", version: 1, handler: service.findIdentifierCandidates },
          { kind: "query", name: "identity.by-resource", version: 1, handler: service.findIdentityByResource },
          { kind: "query", name: "identity.metrics", version: 1, handler: service.readMetrics },
          { kind: "query", name: "identity.relationships", version: 1, handler: service.listRelationships },
          { kind: "command", name: "identity.record-resolution", version: 1, handler: service.recordResolutionDecision }
        ],
        contributions: {
          "api-route-factories": createEntityIdentityApiRouteFactory(service),
          health: {
            name: "entity-identity",
            read: service.readMetrics
          }
        }
      };
    }
  });
}

function createEntityIdentityApiRouteFactory(service) {
  return {
    id: "entity-identity.protected",
    phase: "protected",
    order: 115,
    create: (context = {}) => ({
      id: "entity-identity.protected",
      phase: "protected",
      order: 115,
      handle: async (req, res, url) => {
        if (req.method !== "GET" || url.pathname !== "/api/identity/metrics") return false;
        context.logApi?.(req.method, url.pathname);
        return context.json(res, { ok: true, metrics: await service.readMetrics() });
      }
    })
  };
}

module.exports = {
  ENTITY_IDENTITY_MODULE_CAPABILITIES,
  createEntityIdentityApiRouteFactory,
  createEntityIdentityModule
};
