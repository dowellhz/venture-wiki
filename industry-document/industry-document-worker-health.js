"use strict";

const {
  createWorkerHealthStore,
  readWorkerHealthSync
} = require("../shared/worker-health-store.js");

function createIndustryDocumentWorkerHealthStore({
  filePath,
  now = () => new Date().toISOString(),
  fsPromises
} = {}) {
  return createWorkerHealthStore({ filePath, now, ...(fsPromises ? { fsPromises } : {}) });
}

function readIndustryDocumentWorkerHealthSync(filePath, {
  readFileSync,
  nowMs = Date.now(),
  staleAfterMs = 30_000
} = {}) {
  return readWorkerHealthSync(filePath, {
    ...(readFileSync ? { readFileSync } : {}),
    nowMs,
    staleAfterMs
  });
}

module.exports = {
  createIndustryDocumentWorkerHealthStore,
  readIndustryDocumentWorkerHealthSync
};
