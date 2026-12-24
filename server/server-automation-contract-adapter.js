"use strict";

function createAutomationContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Automation application module catalog is required");
  }
  const execute = (kind, name, message = {}) => applicationModuleCatalog.executeContract({
    kind,
    name,
    version: 1,
    message
  });
  return Object.freeze({
    getCnRadarStatus: (message) => execute("query", "automation.cn-radar.status", message),
    configureCnRadar: (message) => execute("command", "automation.cn-radar.configure", message),
    runCnRadarAction: (message) => execute("command", "automation.cn-radar.action", message),
    readStatus: (message) => execute("query", "automation.wiki-lint.status", message),
    runLint: (message) => execute("command", "automation.wiki-lint.run", message),
    applyFinding: (message) => execute("command", "automation.wiki-lint.apply-finding", message),
    prepareRemediationPatch: (message) => execute(
      "command", "automation.wiki-lint.remediation.prepare", message
    ),
    applyRemediationPatch: (message) => execute(
      "command", "automation.wiki-lint.remediation.apply", message
    ),
    updateConfig: (message) => execute("command", "automation.wiki-lint.configure", message),
    invalidateCache: (targetId) => execute(
      "command", "automation.wiki-lint.invalidate", { targetId }
    )
  });
}

module.exports = { createAutomationContractAdapter };
