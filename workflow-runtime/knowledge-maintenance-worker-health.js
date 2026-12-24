"use strict";

const { readWorkerHealthSync } = require("../shared/worker-health-store.js");

function readKnowledgeMaintenanceWorkerHealth(filePath, {
  enabled = false,
  ...options
} = {}) {
  if (!enabled) return { status: "disabled", state: "disabled", stale: false };
  return readWorkerHealthSync(filePath, options);
}

module.exports = { readKnowledgeMaintenanceWorkerHealth };
