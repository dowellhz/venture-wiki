"use strict";

const { createKnowledgeGapService } = require("./knowledge-gap-service.js");
const { createQaService } = require("./qa-service.js");

function createWorkerQaService({
  repository,
  enqueuePersistedJob,
  id,
  now,
  ...qaDeps
} = {}) {
  return createQaService({
    ...qaDeps,
    knowledgeGapService: createKnowledgeGapService({
      repository,
      appendAuditEvent: qaDeps.appendAuditEvent,
      enqueuePersistedJob,
      id,
      now
    })
  });
}

module.exports = {
  createWorkerQaService
};
