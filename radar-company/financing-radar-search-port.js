"use strict";

function resolveFinancingRadarSearchPort(deps = {}) {
  if (typeof deps.searchPort?.search === "function"
    || typeof deps.searchPort?.searchCompany === "function") {
    return deps.searchPort;
  }
  return null;
}

module.exports = { resolveFinancingRadarSearchPort };
