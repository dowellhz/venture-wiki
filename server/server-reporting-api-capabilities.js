"use strict";

function createDeferredWeeklyFinancingPort(container) {
  const call = (method, args) => container.get("weeklyFinancingService")[method](...args);
  return Object.freeze({
    getStatus: (...args) => call("getStatus", args),
    generateDigest: (...args) => call("generateDigest", args),
    runResearchForDigest: (...args) => call("runResearchForDigest", args),
    sendExistingDigestEmail: (...args) => call("sendExistingDigestEmail", args),
    listEmailSubscriptions: (...args) => call("listEmailSubscriptions", args),
    subscribeEmail: (...args) => call("subscribeEmail", args),
    unsubscribeEmail: (...args) => call("unsubscribeEmail", args)
  });
}

module.exports = { createDeferredWeeklyFinancingPort };
