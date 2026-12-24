"use strict";

const {
  createProductionRuntimeUnitCatalog,
  describeProductionRuntimeUnit
} = require("../core/production-runtime-units.js");

function validateRuntimeEntrypoint({ entrypoint, expectedOwner = "" } = {}) {
  const normalizedEntrypoint = String(entrypoint || "").trim();
  const owner = createProductionRuntimeUnitCatalog().ownerOfEntrypoint(normalizedEntrypoint);
  if (!owner) throw new Error(`Runtime entrypoint is not registered: ${normalizedEntrypoint || "(empty)"}`);
  if (expectedOwner && owner !== expectedOwner) {
    throw new Error(`Runtime entrypoint ${normalizedEntrypoint} is owned by ${owner}, not ${expectedOwner}`);
  }
  return Object.freeze({ entrypoint: normalizedEntrypoint, owner });
}

function validateRuntimeContractEnvironment({
  unitName = "",
  contractVersion = "",
  capabilityVersion = ""
} = {}) {
  const supplied = [unitName, contractVersion, capabilityVersion].some((value) => String(value || "").trim());
  if (!supplied) return Object.freeze({ configured: false });
  const unit = describeProductionRuntimeUnit(unitName);
  if (!unit) throw new Error(`Unknown runtime unit contract: ${unitName || "(empty)"}`);
  if (String(contractVersion || "") !== unit.contractVersion) {
    throw new Error(`Runtime unit ${unit.name} contract version mismatch`);
  }
  if (String(capabilityVersion || "") !== unit.capabilityVersion) {
    throw new Error(`Runtime unit ${unit.name} capability version mismatch`);
  }
  return Object.freeze({ configured: true, unit });
}

module.exports = { validateRuntimeContractEnvironment, validateRuntimeEntrypoint };
