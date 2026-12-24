"use strict";

class EntityIdentityPort {
  async registerIdentity() {
    throw new Error("EntityIdentityPort.registerIdentity must be implemented");
  }

  async findAliasCandidates() {
    throw new Error("EntityIdentityPort.findAliasCandidates must be implemented");
  }

  async findIdentifierCandidates() {
    throw new Error("EntityIdentityPort.findIdentifierCandidates must be implemented");
  }

  async recordResolutionDecision() {
    throw new Error("EntityIdentityPort.recordResolutionDecision must be implemented");
  }

  async readMetrics() {
    throw new Error("EntityIdentityPort.readMetrics must be implemented");
  }

  async splitIdentityRedirect() {
    throw new Error("EntityIdentityPort.splitIdentityRedirect must be implemented");
  }

  async upsertRelationship() {
    throw new Error("EntityIdentityPort.upsertRelationship must be implemented");
  }

  async revokeRelationship() {
    throw new Error("EntityIdentityPort.revokeRelationship must be implemented");
  }

  async listRelationships() {
    throw new Error("EntityIdentityPort.listRelationships must be implemented");
  }

  async findIdentityByResource() {
    throw new Error("EntityIdentityPort.findIdentityByResource must be implemented");
  }
}

module.exports = { EntityIdentityPort };
