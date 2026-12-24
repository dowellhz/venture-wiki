"use strict";
const { createFinancingPublishedEntryBudgetContextService } = require("./financing-published-entry-budget-context-service.js");

function createFinancingClassificationBudgetContextService({ store, budgetSessions }) {
  return createFinancingPublishedEntryBudgetContextService({ budgetSessions, kind: "classification-job",
    readBinding: store?.readRadarClassificationBudgetBinding?.bind(store) });
}
module.exports = { createFinancingClassificationBudgetContextService };
