"use strict";

const {
  createEntryIdentityProjectionService
} = require("../identity/entry-identity-projection-service.js");
const {
  createPersonCompanyRelationshipProjectionService
} = require("../identity/person-company-relationship-projection-service.js");
const {
  createInvestorCompanyRelationshipProjectionService
} = require("../identity/investor-company-relationship-projection-service.js");
function createKnowledgeMaintenanceIdentityRuntime({
  identityStore,
  relationshipStore,
  readEntryById,
  readUsCompanyFundingBundle
} = {}) {
  if (typeof identityStore?.registerIdentity !== "function") {
    throw new Error("identityStore.registerIdentity is required");
  }
  if (typeof relationshipStore?.findIdentityByResource !== "function") {
    throw new Error("relationshipStore.findIdentityByResource is required");
  }
  if (typeof relationshipStore?.listRelationships !== "function") {
    throw new Error("relationshipStore.listRelationships is required");
  }
  if (typeof relationshipStore?.upsertRelationship !== "function") {
    throw new Error("relationshipStore.upsertRelationship is required");
  }
  if (typeof relationshipStore?.revokeRelationship !== "function") {
    throw new Error("relationshipStore.revokeRelationship is required");
  }
  if (typeof readEntryById !== "function") throw new Error("readEntryById is required");
  if (typeof readUsCompanyFundingBundle !== "function") {
    throw new Error("readUsCompanyFundingBundle is required");
  }
  const personCompanyRelationshipProjection = createPersonCompanyRelationshipProjectionService({
    findIdentityByResource: relationshipStore.findIdentityByResource.bind(relationshipStore),
    listRelationships: relationshipStore.listRelationships.bind(relationshipStore),
    upsertRelationship: relationshipStore.upsertRelationship.bind(relationshipStore),
    revokeRelationship: relationshipStore.revokeRelationship.bind(relationshipStore)
  });
  const entryIdentityProjection = createEntryIdentityProjectionService({
    readEntry: readEntryById,
    registerIdentity: identityStore.registerIdentity.bind(identityStore),
    projectPersonCompanyRelationships:
      personCompanyRelationshipProjection.projectPersonCompanyRelationships
  });
  const investorRelationshipProjection = createInvestorCompanyRelationshipProjectionService({
    readFundingBundle: readUsCompanyFundingBundle,
    findIdentityByResource: relationshipStore.findIdentityByResource.bind(relationshipStore),
    registerIdentity: identityStore.registerIdentity.bind(identityStore),
    listRelationships: relationshipStore.listRelationships.bind(relationshipStore),
    upsertRelationship: relationshipStore.upsertRelationship.bind(relationshipStore),
    revokeRelationship: relationshipStore.revokeRelationship.bind(relationshipStore)
  });

  return Object.freeze({
    entryIdentityProjection,
    investorRelationshipProjection
  });
}

module.exports = { createKnowledgeMaintenanceIdentityRuntime };
