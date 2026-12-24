"use strict";

const DISCOVERY_SEED_SOURCE_ROLE = "discovery-seed";

function normalizeCompanySourceRole(value = "") {
  const role = String(value || "").trim();
  return role === DISCOVERY_SEED_SOURCE_ROLE ? role : "";
}

function isCompanyDiscoverySeed(value = {}) {
  const role = value && typeof value === "object" ? value.sourceRole : value;
  return normalizeCompanySourceRole(role) === DISCOVERY_SEED_SOURCE_ROLE;
}

module.exports = {
  DISCOVERY_SEED_SOURCE_ROLE,
  isCompanyDiscoverySeed,
  normalizeCompanySourceRole
};
