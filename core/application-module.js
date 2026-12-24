"use strict";

const APPLICATION_MODULE_KIND = "enterprise-wiki.application-module";
const { normalizeApplicationContracts } = require("./contracts/application-contract.js");

function defineApplicationModule(definition = {}) {
  const name = normalizeIdentifier(definition.name, "module name");
  const version = String(definition.version || "").trim();
  if (!version) throw new Error(`Application module "${name}" requires a version`);
  if (typeof definition.create !== "function") {
    throw new Error(`Application module "${name}" requires a create function`);
  }
  const requires = normalizeCapabilityList(definition.requires, `${name}.requires`);
  const optional = normalizeCapabilityList(definition.optional, `${name}.optional`);
  const provides = normalizeCapabilityList(definition.provides, `${name}.provides`);
  const contracts = normalizeApplicationContracts(definition.contracts, `${name}.contracts`);
  assertDisjoint(name, requires, optional, "required and optional");
  assertDisjoint(name, requires, provides, "required and provided");
  assertDisjoint(name, optional, provides, "optional and provided");
  return Object.freeze({
    kind: APPLICATION_MODULE_KIND,
    name,
    version,
    requires: Object.freeze(requires),
    optional: Object.freeze(optional),
    provides: Object.freeze(provides),
    contracts: Object.freeze(contracts),
    create: definition.create
  });
}

function isApplicationModule(value) {
  return value?.kind === APPLICATION_MODULE_KIND
    && typeof value.name === "string"
    && typeof value.create === "function";
}

function normalizeCapabilityList(values = [], label = "capabilities") {
  if (!Array.isArray(values)) throw new Error(`${label} must be an array`);
  const normalized = values.map((value) => normalizeIdentifier(value, label));
  if (new Set(normalized).size !== normalized.length) {
    throw new Error(`${label} contains duplicate capabilities`);
  }
  return normalized;
}

function normalizeIdentifier(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(normalized)) {
    throw new Error(`${label} must use a stable lowercase identifier`);
  }
  return normalized;
}

function assertDisjoint(moduleName, left, right, label) {
  const overlap = left.filter((value) => right.includes(value));
  if (overlap.length) {
    throw new Error(`Application module "${moduleName}" has ${label} capabilities: ${overlap.join(", ")}`);
  }
}

module.exports = {
  APPLICATION_MODULE_KIND,
  defineApplicationModule,
  isApplicationModule,
  normalizeCapabilityList
};
