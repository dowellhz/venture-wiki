"use strict";

function createRuntimeUnitJobOwnership({ catalog, runtimeUnitName } = {}) {
  if (!catalog?.get || !catalog?.ownerOfJobType) throw new Error("Runtime unit catalog is required");
  const name = String(runtimeUnitName || "").trim();
  const unit = catalog.get(name);
  if (!unit) throw new Error(`Unknown runtime unit "${name || "(empty)"}"`);
  if (unit.kind !== "worker") throw new Error(`Runtime unit "${name}" cannot claim background jobs`);

  function partition(jobTypes = []) {
    if (!Array.isArray(jobTypes)) throw new Error("Job types must be an array");
    const result = { owned: [], foreign: [], unregistered: [] };
    for (const rawType of jobTypes) {
      const type = String(rawType || "").trim();
      if (!type) throw new Error("Job type must be a non-empty string");
      const owner = catalog.ownerOfJobType(type);
      if (!owner) result.unregistered.push(type);
      else if (owner === name) result.owned.push(type);
      else result.foreign.push(Object.freeze({ type, owner }));
    }
    return Object.freeze({
      owned: Object.freeze(result.owned),
      foreign: Object.freeze(result.foreign),
      unregistered: Object.freeze(result.unregistered)
    });
  }

  function select(jobTypes = [], { rejectUnregistered = true } = {}) {
    const result = partition(jobTypes);
    if (rejectUnregistered && result.unregistered.length) {
      throw new Error(`Runtime unit "${name}" received unregistered job types: ${result.unregistered.join(", ")}`);
    }
    return result.owned;
  }

  function assertOwns(jobType) {
    const type = String(jobType || "").trim();
    const owner = catalog.ownerOfJobType(type);
    if (owner !== name) {
      throw new Error(owner
        ? `Job type "${type}" is owned by runtime unit "${owner}", not "${name}"`
        : `Job type "${type}" has no registered runtime owner`);
    }
    return true;
  }

  return Object.freeze({ assertOwns, partition, select, unit });
}

module.exports = { createRuntimeUnitJobOwnership };
