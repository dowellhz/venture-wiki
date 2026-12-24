"use strict";

function createReportingContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Reporting application module catalog is required");
  }
  const execute = (kind, name, message = {}) => applicationModuleCatalog.executeContract({
    kind,
    name,
    version: 1,
    message
  });
  return Object.freeze({
    renderEntryPdf: (entryId) => execute("query", "reporting.entry-pdf.render", { entryId }),
    list: (actor) => execute("query", "reporting.entity-watch.list", { actor }),
    readFeed: (actor, options) => execute(
      "query", "reporting.entity-watch.feed", { actor, options }
    ),
    subscribe: (message) => execute("command", "reporting.entity-watch.subscribe", message),
    unsubscribe: (message) => execute("command", "reporting.entity-watch.unsubscribe", message),
    markSeen: (message) => execute("command", "reporting.entity-watch.seen", message),
    getStatus: (message) => execute("query", "reporting.weekly-financing.status", message),
    generateDigest: (message) => execute("command", "reporting.weekly-financing.generate", message),
    runResearchForDigest: (message) => execute(
      "command", "reporting.weekly-financing.research", message
    ),
    sendExistingDigestEmail: (message) => execute(
      "command", "reporting.weekly-financing.send", message
    ),
    listEmailSubscriptions: () => execute(
      "query", "reporting.weekly-financing.subscriptions"
    ),
    subscribeEmail: (message) => execute(
      "command", "reporting.weekly-financing.subscribe", message
    ),
    unsubscribeEmail: (message) => execute(
      "command", "reporting.weekly-financing.unsubscribe", message
    )
  });
}

module.exports = { createReportingContractAdapter };
