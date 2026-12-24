"use strict";
const { readRadarPublishedEntryBudgetOwner, lockRadarPublishedEntryBudgetOwner } = require("./postgres-radar-published-entry-budget-guard.js");

module.exports = {
  readRadarClassificationBudgetOwner: (client, identity) => readRadarPublishedEntryBudgetOwner(client, { ...identity, kind: "classification-job" }),
  lockRadarClassificationBudgetOwner: (client, identity) => lockRadarPublishedEntryBudgetOwner(client, { ...identity, kind: "classification-job" })
};
