"use strict";

const CONTRACT_KINDS = Object.freeze({
  COMMAND: "command",
  QUERY: "query",
  EVENT: "event",
  WORKER: "worker",
  HEALTH: "health"
});

const CONTRACT_ROLES = Object.freeze({
  command: Object.freeze(["calls", "handles"]),
  query: Object.freeze(["calls", "handles"]),
  event: Object.freeze(["publishes", "subscribes"]),
  worker: Object.freeze(["runs"]),
  health: Object.freeze(["reports"])
});

function defineApplicationContract(definition = {}) {
  const kind = normalizeKind(definition.kind);
  const name = normalizeContractName(definition.name, "contract name");
  const version = normalizeVersion(definition.version);
  const role = String(definition.role || "").trim();
  if (!CONTRACT_ROLES[kind].includes(role)) {
    throw new Error(`Application contract "${name}.v${version}" has invalid ${kind} role "${role || "(empty)"}"`);
  }
  const schemaId = normalizeContractName(
    definition.schemaId || `${name}.v${version}`,
    "contract schemaId"
  );
  return Object.freeze({ kind, name, version, role, schemaId });
}

function normalizeApplicationContracts(values = [], label = "application contracts") {
  if (!Array.isArray(values)) throw new Error(`${label} must be an array`);
  const contracts = values.map((value) => defineApplicationContract(value));
  const identities = contracts.map(contractIdentity);
  if (new Set(identities).size !== identities.length) {
    throw new Error(`${label} contains duplicate contract declarations`);
  }
  return contracts;
}

function contractIdentity(contract) {
  return `${contract.kind}:${contract.name}:v${contract.version}:${contract.role}`;
}

function contractVersionIdentity(contract) {
  return `${contract.kind}:${contract.name}:v${contract.version}`;
}

function normalizeKind(value) {
  const kind = String(value || "").trim();
  if (!Object.values(CONTRACT_KINDS).includes(kind)) {
    throw new Error(`Application contract kind "${kind || "(empty)"}" is not supported`);
  }
  return kind;
}

function normalizeVersion(value) {
  const version = Number(value);
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new Error("Application contract version must be a positive integer");
  }
  return version;
}

function normalizeContractName(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(normalized)) {
    throw new Error(`${label} must use a stable lowercase identifier`);
  }
  return normalized;
}

module.exports = {
  CONTRACT_KINDS,
  CONTRACT_ROLES,
  contractIdentity,
  contractVersionIdentity,
  defineApplicationContract,
  normalizeApplicationContracts
};
