"use strict";

const { Result } = require("../shared/result.js");

const WIKI_LINT_CONTRACTS = Object.freeze([
  query("automation.wiki-lint.status"),
  command("automation.wiki-lint.run"),
  command("automation.wiki-lint.apply-finding"),
  command("automation.wiki-lint.remediation.prepare"),
  command("automation.wiki-lint.remediation.apply"),
  command("automation.wiki-lint.configure"),
  command("automation.wiki-lint.invalidate")
]);

function createWikiLintContractRuntime({ port } = {}) {
  const service = Object.freeze({
    readWikiLintStatus: (message) => invoke(port, "readStatus", [message]),
    runWikiLint: (message) => invoke(port, "runLint", [message]),
    applyWikiLintFinding: (message) => invoke(port, "applyFinding", [message]),
    prepareWikiLintRemediation: (message) => invoke(port, "prepareRemediationPatch", [message]),
    applyWikiLintRemediation: (message) => invoke(port, "applyRemediationPatch", [message]),
    configureWikiLint: (message) => invoke(port, "updateConfig", [message]),
    invalidateWikiLint: (message = {}) => invoke(port, "invalidateCache", [message.targetId])
  });
  return {
    service,
    contractHandlers: [
      handler("query", "automation.wiki-lint.status", service.readWikiLintStatus),
      handler("command", "automation.wiki-lint.run", service.runWikiLint),
      handler("command", "automation.wiki-lint.apply-finding", service.applyWikiLintFinding),
      handler("command", "automation.wiki-lint.remediation.prepare", service.prepareWikiLintRemediation),
      handler("command", "automation.wiki-lint.remediation.apply", service.applyWikiLintRemediation),
      handler("command", "automation.wiki-lint.configure", service.configureWikiLint),
      handler("command", "automation.wiki-lint.invalidate", service.invalidateWikiLint)
    ]
  };
}

function invoke(port, method, args = []) {
  return typeof port?.[method] === "function"
    ? port[method](...args)
    : Result.fail(`Wiki Lint capability unavailable: ${method}`, { unavailable: true });
}

function query(name) {
  return Object.freeze({ kind: "query", name, version: 1, role: "handles" });
}

function command(name) {
  return Object.freeze({ kind: "command", name, version: 1, role: "handles" });
}

function handler(kind, name, contractHandler) {
  return { kind, name, version: 1, handler: contractHandler };
}

module.exports = { WIKI_LINT_CONTRACTS, createWikiLintContractRuntime };
