"use strict";

const {
  contractIdentity,
  contractVersionIdentity,
  normalizeApplicationContracts
} = require("./application-contract.js");

const EXCLUSIVE_ROLES = new Set(["handles", "publishes", "runs", "reports"]);

function createApplicationContractRegistry() {
  const declarations = new Map();
  const exclusiveOwners = new Map();

  function registerModule(moduleName, values = []) {
    const contracts = normalizeApplicationContracts(values, `${moduleName}.contracts`);
    validateSchemas(moduleName, contracts);
    validateOwners(moduleName, contracts);
    for (const contract of contracts) {
      const versionKey = contractVersionIdentity(contract);
      const records = declarations.get(versionKey) || [];
      records.push(Object.freeze({ module: moduleName, ...contract }));
      declarations.set(versionKey, records);
      if (EXCLUSIVE_ROLES.has(contract.role)) {
        exclusiveOwners.set(ownerIdentity(contract), moduleName);
      }
    }
  }

  function describe() {
    return [...declarations.values()]
      .flat()
      .map((record) => ({ ...record }))
      .sort(compareContracts);
  }

  function validateSchemas(moduleName, contracts) {
    const localSchemas = new Map();
    for (const contract of contracts) {
      const versionKey = contractVersionIdentity(contract);
      const localSchema = localSchemas.get(versionKey);
      if (localSchema && localSchema !== contract.schemaId) {
        throw new Error(
          `Application module "${moduleName}" declares incompatible schemas for ${versionKey}`
        );
      }
      localSchemas.set(versionKey, contract.schemaId);
      const records = declarations.get(versionKey) || [];
      const incompatible = records.find((record) => record.schemaId !== contract.schemaId);
      if (incompatible) {
        throw new Error(
          `Application module "${moduleName}" declares incompatible schema for ${contractVersionIdentity(contract)}; `
          + `expected "${incompatible.schemaId}" but received "${contract.schemaId}"`
        );
      }
    }
  }

  function validateOwners(moduleName, contracts) {
    for (const contract of contracts) {
      if (!EXCLUSIVE_ROLES.has(contract.role)) continue;
      const key = ownerIdentity(contract);
      const owner = exclusiveOwners.get(key);
      if (owner && owner !== moduleName) {
        throw new Error(
          `Application contract "${contractIdentity(contract)}" is already owned by module "${owner}"`
        );
      }
    }
  }

  return Object.freeze({ describe, registerModule });
}

function ownerIdentity(contract) {
  return `${contractVersionIdentity(contract)}:${contract.role}`;
}

function compareContracts(left, right) {
  return `${left.kind}:${left.name}:${left.version}:${left.role}:${left.module}`
    .localeCompare(`${right.kind}:${right.name}:${right.version}:${right.role}:${right.module}`);
}

module.exports = { createApplicationContractRegistry };
