"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  validateBatchIngestOwnershipConfig,
  validateIngestWorkerOwnershipConfig,
  validateIndustryDocumentWorkerOwnershipConfig,
  validateMaintenanceSchedulerOwnershipConfig,
  validatePersonDuplicateWorkerOwnershipConfig,
  validateWikiLintWorkerOwnershipConfig,
  validatePresentationWorkerOwnershipConfig,
  validateReportDeliveryConfig,
  validateReportSchedulerOwnershipConfig,
  validateServerJobOwnershipConfig
} = require("../scripts/runtime-unit-worker-config.js");

test("batch ingest execution moves only after the API releases ownership", () => {
  assert.throws(() => validateBatchIngestOwnershipConfig({
    serverQueueEnabled: true,
    contentQueueEnabled: true,
    contentWorkerActive: true
  }), /Duplicate batch ingest/);
  assert.throws(() => validateBatchIngestOwnershipConfig({
    serverQueueEnabled: false,
    contentQueueEnabled: true,
    contentWorkerActive: false
  }), /requires an active content-worker/);
  assert.equal(validateBatchIngestOwnershipConfig({
    serverQueueEnabled: false,
    contentQueueEnabled: true,
    contentWorkerActive: true
  }).owner, "content-worker");
});

test("legacy worker remains the default sole owner", () => {
  const result = validateIngestWorkerOwnershipConfig();
  assert.equal(result.owners["content-worker"], "scripts/ingest-worker.mjs");
  assert.equal(result.owners["knowledge-maintenance-worker"], "scripts/ingest-worker.mjs");
});

test("maintenance schedulers have at most one runtime owner", () => {
  assert.throws(() => validateMaintenanceSchedulerOwnershipConfig({
    serverSchedulersEnabled: true,
    maintenanceSchedulerWorkerEnabled: true
  }), /Duplicate maintenance scheduler owners/);
  assert.equal(validateMaintenanceSchedulerOwnershipConfig({
    serverSchedulersEnabled: false,
    maintenanceSchedulerWorkerEnabled: true
  }).owner, "knowledge-maintenance-worker");
});

test("split workers require API recovery to release their migrated job types", () => {
  assert.throws(() => validateServerJobOwnershipConfig({
    contentWorkerEnabled: true
  }), /entry-regenerate/);
  assert.throws(() => validateServerJobOwnershipConfig({
    maintenanceJobWorkerEnabled: true,
    serverRecoveryMode: "without-content"
  }), /wiki-lint-research/);
  assert.deepEqual(validateServerJobOwnershipConfig({
    contentWorkerEnabled: true,
    maintenanceJobWorkerEnabled: true,
    serverRecoveryMode: "disabled"
  }).serverTypes, []);
  assert.throws(() => validateServerJobOwnershipConfig({
    contentWorkerEnabled: true,
    serverRecoveryMode: "meeting-only"
  }), /meeting-prep/);
});

test("durable delivery requires both publication dispatcher and delivery worker", () => {
  assert.throws(() => validateReportDeliveryConfig({ durableDeliveryEnabled: true }), /DURABLE_CONSUMERS/);
  assert.throws(() => validateReportDeliveryConfig({
    durableDeliveryEnabled: true,
    publicationDispatcherEnabled: true
  }), /REPORT_DELIVERY_WORKER/);
  assert.equal(validateReportDeliveryConfig({
    durableDeliveryEnabled: true,
    publicationDispatcherEnabled: true,
    reportDeliveryWorkerEnabled: true
  }).enabled, true);
});

test("report scheduler moves to the target worker only with one durable owner", () => {
  assert.throws(() => validateReportSchedulerOwnershipConfig({
    compatibilityWorkerEnabled: true,
    targetSchedulerEnabled: true,
    reportDeliveryWorkerEnabled: true,
    durableScheduleEnabled: true
  }), /Duplicate financing report scheduler/);
  assert.throws(() => validateReportSchedulerOwnershipConfig({
    compatibilityWorkerEnabled: false,
    targetSchedulerEnabled: true
  }), /REPORT_DELIVERY_WORKER_ENABLED/);
  assert.throws(() => validateReportSchedulerOwnershipConfig({
    compatibilityWorkerEnabled: false,
    targetSchedulerEnabled: true,
    reportDeliveryWorkerEnabled: true
  }), /DURABLE_SCHEDULE/);
  assert.equal(validateReportSchedulerOwnershipConfig({
    compatibilityWorkerEnabled: false,
    targetSchedulerEnabled: true,
    reportDeliveryWorkerEnabled: true,
    durableScheduleEnabled: true
  }).owner, "report-delivery-worker");
});

test("entry presentation jobs move to content worker with one active owner", () => {
  assert.throws(() => validatePresentationWorkerOwnershipConfig({
    compatibilityWorkerEnabled: true,
    contentCapabilityEnabled: true,
    contentWorkerActive: true
  }), /Duplicate entry presentation/);
  assert.throws(() => validatePresentationWorkerOwnershipConfig({
    compatibilityWorkerEnabled: false,
    contentCapabilityEnabled: true,
    contentWorkerActive: false
  }), /requires an active content-worker/);
  assert.equal(validatePresentationWorkerOwnershipConfig({
    compatibilityWorkerEnabled: false,
    contentCapabilityEnabled: true,
    contentWorkerActive: true
  }).owner, "content-worker");
});

test("industry document jobs move to content worker with one active owner", () => {
  assert.throws(() => validateIndustryDocumentWorkerOwnershipConfig({
    compatibilityWorkerEnabled: true,
    contentCapabilityEnabled: true,
    contentWorkerActive: true
  }), /Duplicate industry document/);
  assert.throws(() => validateIndustryDocumentWorkerOwnershipConfig({
    compatibilityWorkerEnabled: false,
    contentCapabilityEnabled: true
  }), /requires an active content-worker/);
  assert.equal(validateIndustryDocumentWorkerOwnershipConfig({
    compatibilityWorkerEnabled: false,
    contentCapabilityEnabled: true,
    contentWorkerActive: true
  }).owner, "content-worker");
});

test("person duplicate schedule moves to maintenance worker with one owner", () => {
  assert.throws(() => validatePersonDuplicateWorkerOwnershipConfig({
    compatibilityWorkerEnabled: true,
    targetCapabilityEnabled: true,
    maintenanceWorkerEnabled: true
  }), /Duplicate person duplicate/);
  assert.throws(() => validatePersonDuplicateWorkerOwnershipConfig({
    compatibilityWorkerEnabled: false,
    targetCapabilityEnabled: true,
    maintenanceWorkerEnabled: false
  }), /requires KNOWLEDGE_MAINTENANCE_WORKER_ENABLED/);
  assert.equal(validatePersonDuplicateWorkerOwnershipConfig({
    compatibilityWorkerEnabled: false,
    targetCapabilityEnabled: true,
    maintenanceWorkerEnabled: true
  }).owner, "knowledge-maintenance-worker");
});

test("wiki lint schedule moves to maintenance worker with one owner", () => {
  assert.throws(() => validateWikiLintWorkerOwnershipConfig({
    compatibilityWorkerEnabled: true,
    targetCapabilityEnabled: true,
    maintenanceWorkerEnabled: true
  }), /Duplicate wiki lint/);
  assert.throws(() => validateWikiLintWorkerOwnershipConfig({
    compatibilityWorkerEnabled: false,
    targetCapabilityEnabled: true,
    maintenanceWorkerEnabled: false
  }), /requires KNOWLEDGE_MAINTENANCE_WORKER_ENABLED/);
  assert.equal(validateWikiLintWorkerOwnershipConfig({
    compatibilityWorkerEnabled: false,
    targetCapabilityEnabled: true,
    maintenanceWorkerEnabled: true
  }).owner, "knowledge-maintenance-worker");
});

test("split workers can jointly own disjoint claim scopes", () => {
  const result = validateIngestWorkerOwnershipConfig({
    ingestEnabled: false,
    contentWorkerEnabled: true,
    maintenanceJobWorkerEnabled: true
  });
  assert.equal(result.owners["content-worker"], "scripts/content-worker.mjs");
  assert.equal(
    result.owners["knowledge-maintenance-worker"],
    "scripts/knowledge-maintenance-job-worker.mjs"
  );
});

test("startup validation rejects every duplicate claim-owner combination", () => {
  assert.throws(() => validateIngestWorkerOwnershipConfig({
    ingestEnabled: true,
    ingestMode: "legacy",
    contentWorkerEnabled: true
  }), /Duplicate content-worker/);
  assert.throws(() => validateIngestWorkerOwnershipConfig({
    ingestEnabled: true,
    ingestMode: "content-worker",
    contentWorkerEnabled: true
  }), /Duplicate content-worker/);
  assert.throws(() => validateIngestWorkerOwnershipConfig({
    ingestEnabled: true,
    ingestMode: "knowledge-maintenance-worker",
    maintenanceJobWorkerEnabled: true
  }), /Duplicate knowledge-maintenance-worker/);
});
