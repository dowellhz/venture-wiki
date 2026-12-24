"use strict";

function createCapabilityView(capabilities, repositories = {}) {
  const ports = normalizePorts(repositories);
  const dataAccess = {};
  for (const capability of capabilities) {
    const owners = ports.filter((port) => typeof port[capability] === "function");
    if (owners.length > 1) {
      throw new Error(`Data Access capability ${capability} has multiple Repository owners`);
    }
    if (owners.length === 1) {
      dataAccess[capability] = owners[0][capability].bind(owners[0]);
    }
  }
  return Object.freeze(dataAccess);
}

function createRequiredCapabilityView(name, capabilities, repositories = {}) {
  const dataAccess = createCapabilityView(capabilities, repositories);
  const missing = capabilities.filter((capability) => typeof dataAccess[capability] !== "function");
  if (missing.length) {
    throw Object.assign(
      new Error(`Data Access ${name} is missing required capabilities: ${missing.join(", ")}`),
      {
        code: "DATA_ACCESS_CAPABILITY_MISSING",
        dataAccess: name,
        missing: Object.freeze([...missing])
      }
    );
  }
  return dataAccess;
}

function normalizePorts(repositories) {
  if (Array.isArray(repositories)) return repositories.filter(isPort);
  if (!repositories || typeof repositories !== "object") return [];
  return Object.values(repositories).filter(isPort);
}

function isPort(value) {
  return Boolean(value) && typeof value === "object";
}

module.exports = { createCapabilityView, createRequiredCapabilityView };
