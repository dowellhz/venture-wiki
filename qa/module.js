"use strict";

const { defineApplicationModule } = require("../core/application-module.js");
const {
  createRetrievalProjectionContractRuntime,
  RETRIEVAL_PROJECTION_CONTRACTS
} = require("./retrieval-projection-contract-service.js");
const {
  LEGAL_WORKSPACE_CONTRACTS,
  createLegalWorkspaceContractRuntime
} = require("./legal-workspace-contract-service.js");

const RETRIEVAL_QA_MODULE_CAPABILITIES = Object.freeze({
  COMPANY_SIMILARITY: "retrieval-qa.company-similarity",
  ENGINE: "retrieval-qa.answer-engine",
  LEGAL_WORKSPACE: "retrieval-qa.legal-workspace",
  RECOMMENDATION: "retrieval-qa.recommendation",
  RELATION: "retrieval-qa.content-relation",
  RESEARCH_GRAPH: "retrieval-qa.research-graph",
  SEARCH_INDEX: "retrieval-qa.search-index",
  WIKI_SEARCH: "retrieval-qa.wiki-search",
  US_COMPANY_SIMILARITY: "retrieval-qa.us-company-similarity",
  SERVICE: "retrieval-qa.service"
});

function createRetrievalQaModule() {
  const capability = RETRIEVAL_QA_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "retrieval-qa",
    version: "1",
    requires: [capability.ENGINE],
    optional: [
      capability.RELATION,
      capability.LEGAL_WORKSPACE,
      capability.RESEARCH_GRAPH,
      capability.RECOMMENDATION,
      capability.SEARCH_INDEX,
      capability.WIKI_SEARCH,
      capability.COMPANY_SIMILARITY,
      capability.US_COMPANY_SIMILARITY
    ],
    provides: [capability.SERVICE],
    contracts: [
      { kind: "query", name: "qa.answer", version: 1, role: "handles" },
      ...RETRIEVAL_PROJECTION_CONTRACTS,
      ...LEGAL_WORKSPACE_CONTRACTS
    ],
    create: (context) => {
      const engine = context[capability.ENGINE];
      if (typeof engine?.answerQuestion !== "function") {
        throw new Error("Retrieval QA engine method unavailable: answerQuestion");
      }
      const service = Object.freeze({
        answer: (message) => engine.answerQuestion(message)
      });
      const projections = createRetrievalProjectionContractRuntime({ context, capability });
      const legal = createLegalWorkspaceContractRuntime({ port: context[capability.LEGAL_WORKSPACE] });
      return {
        capabilities: {
          [capability.SERVICE]: Object.freeze({ ...service, ...projections.service, ...legal.service })
        },
        contractHandlers: [{
          kind: "query",
          name: "qa.answer",
          version: 1,
          handler: service.answer
        }, ...projections.contractHandlers, ...legal.contractHandlers]
      };
    }
  });
}

module.exports = { RETRIEVAL_QA_MODULE_CAPABILITIES, createRetrievalQaModule };
