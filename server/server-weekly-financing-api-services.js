"use strict";

const path = require("node:path");
const { getRuntimeEnvObject } = require("../shared/runtime-config.js");
const { createWeeklyFinancingEmailSender } = require("../weekly-financing/email-sender.js");
const { createWeeklyFinancingService } = require("../weekly-financing/weekly-financing-service.js");

function registerWeeklyFinancingApiServices(container, {
  appendAuditEvent,
  paths,
  stateAccess
} = {}) {
  return container.register("weeklyFinancingService", ({ postgresWikiStore }) => createWeeklyFinancingService({
    emailSender: createWeeklyFinancingEmailSender({ env: getRuntimeEnvObject() }),
    rootDir: paths.rootDir,
    dataDir: path.join(paths.dataDir, "weekly-financing"),
    postgresWikiStore,
    readState: stateAccess.readState,
    writeState: stateAccess.writeState,
    appendAuditEvent
  }), ["postgresWikiStore"]);
}

module.exports = { registerWeeklyFinancingApiServices };
