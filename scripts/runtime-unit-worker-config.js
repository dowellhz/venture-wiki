"use strict";

const { resolveServerResumableJobTypes } = require("../server/server-lifecycle.js");
const { createProductionRuntimeUnitCatalog } = require("../core/production-runtime-units.js");

const RUNTIME_CATALOG = createProductionRuntimeUnitCatalog();
const API_OWNER = requireEntrypointOwner("server.mjs");
const CONTENT_OWNER = requireEntrypointOwner("scripts/content-worker.mjs");
const MAINTENANCE_OWNER = requireEntrypointOwner("scripts/knowledge-maintenance-worker.mjs");
const REPORT_OWNER = requireEntrypointOwner("scripts/report-delivery-worker.mjs");
const SPLIT_MODES = new Set([CONTENT_OWNER, MAINTENANCE_OWNER]);

function validateIngestWorkerOwnershipConfig({
  ingestEnabled = true,
  ingestMode = "legacy",
  contentWorkerEnabled = false,
  maintenanceJobWorkerEnabled = false
} = {}) {
  const mode = String(ingestMode || "legacy").trim();
  if (mode !== "legacy" && !SPLIT_MODES.has(mode)) {
    throw new Error(`INGEST_WORKER_RUNTIME_UNIT has unsupported value "${mode}"`);
  }
  const active = [];
  if (ingestEnabled) active.push({ entrypoint: "scripts/ingest-worker.mjs", mode });
  if (contentWorkerEnabled) active.push({ entrypoint: "scripts/content-worker.mjs", mode: CONTENT_OWNER });
  if (maintenanceJobWorkerEnabled) {
    active.push({
      entrypoint: "scripts/knowledge-maintenance-job-worker.mjs",
      mode: MAINTENANCE_OWNER
    });
  }
  const owners = new Map();
  for (const worker of active) {
    const scopes = worker.mode === "legacy"
      ? [CONTENT_OWNER, MAINTENANCE_OWNER]
      : [worker.mode];
    for (const scope of scopes) {
      const current = owners.get(scope);
      if (current) {
        throw new Error(`Duplicate ${scope} claim owners: ${current} and ${worker.entrypoint}`);
      }
      owners.set(scope, worker.entrypoint);
    }
  }
  return Object.freeze({ active: Object.freeze(active), owners: Object.freeze(Object.fromEntries(owners)) });
}

function validateReportDeliveryConfig({
  durableDeliveryEnabled = false,
  publicationDispatcherEnabled = false,
  reportDeliveryWorkerEnabled = false
} = {}) {
  if (!durableDeliveryEnabled) return Object.freeze({ enabled: false });
  const missing = [];
  if (!publicationDispatcherEnabled) missing.push("ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED=1");
  if (!reportDeliveryWorkerEnabled) missing.push("REPORT_DELIVERY_WORKER_ENABLED=1");
  if (missing.length) {
    throw new Error(`Durable financing report delivery requires ${missing.join(" and ")}`);
  }
  return Object.freeze({
    enabled: true,
    dispatcher: requireEntrypoint("scripts/knowledge-maintenance-worker.mjs", MAINTENANCE_OWNER),
    deliveryWorker: requireEntrypoint("scripts/report-delivery-worker.mjs", REPORT_OWNER)
  });
}

function validateReportSchedulerOwnershipConfig({
  compatibilityWorkerEnabled = true,
  targetSchedulerEnabled = false,
  reportDeliveryWorkerEnabled = false,
  durableScheduleEnabled = false
} = {}) {
  if (compatibilityWorkerEnabled && targetSchedulerEnabled) {
    throw new Error("Duplicate financing report scheduler owners: financing-report-worker and report-delivery-worker");
  }
  if (targetSchedulerEnabled && !reportDeliveryWorkerEnabled) {
    throw new Error("REPORT_DELIVERY_SCHEDULER_ENABLED=1 requires REPORT_DELIVERY_WORKER_ENABLED=1");
  }
  if (targetSchedulerEnabled && !durableScheduleEnabled) {
    throw new Error("REPORT_DELIVERY_SCHEDULER_ENABLED=1 requires FINANCING_REPORT_DURABLE_SCHEDULE_ENABLED=1");
  }
  return Object.freeze({
    owner: targetSchedulerEnabled
      ? requireScheduleOwner("weekly-financing-report")
      : compatibilityWorkerEnabled ? "financing-report-worker" : ""
  });
}

function validatePresentationWorkerOwnershipConfig({
  compatibilityWorkerEnabled = true,
  contentCapabilityEnabled = false,
  contentWorkerActive = false
} = {}) {
  if (compatibilityWorkerEnabled && contentCapabilityEnabled) {
    throw new Error("Duplicate entry presentation claim owners: entry-presentation-worker and content-worker");
  }
  if (contentCapabilityEnabled && !contentWorkerActive) {
    throw new Error("CONTENT_ENTRY_PRESENTATION_ENABLED=1 requires an active content-worker");
  }
  return Object.freeze({
    owner: contentCapabilityEnabled
      ? requireJobOwner("entry-presentation-generate")
      : compatibilityWorkerEnabled ? "entry-presentation-worker" : ""
  });
}

function validateIndustryDocumentWorkerOwnershipConfig({
  compatibilityWorkerEnabled = true,
  contentCapabilityEnabled = false,
  contentWorkerActive = false
} = {}) {
  if (compatibilityWorkerEnabled && contentCapabilityEnabled) {
    throw new Error("Duplicate industry document claim owners: industry-document-worker and content-worker");
  }
  if (contentCapabilityEnabled && !contentWorkerActive) {
    throw new Error("CONTENT_INDUSTRY_DOCUMENT_ENABLED=1 requires an active content-worker");
  }
  return Object.freeze({
    owner: contentCapabilityEnabled
      ? requireJobOwner("industry-paper-analysis")
      : compatibilityWorkerEnabled ? "industry-document-worker" : ""
  });
}

function validatePersonDuplicateWorkerOwnershipConfig({
  compatibilityWorkerEnabled = true,
  targetCapabilityEnabled = false,
  maintenanceWorkerEnabled = false
} = {}) {
  if (compatibilityWorkerEnabled && targetCapabilityEnabled) {
    throw new Error("Duplicate person duplicate scheduler owners: person-duplicate-judge-worker and knowledge-maintenance-worker");
  }
  if (targetCapabilityEnabled && !maintenanceWorkerEnabled) {
    throw new Error("KNOWLEDGE_MAINTENANCE_PERSON_DUPLICATE_ENABLED=1 requires KNOWLEDGE_MAINTENANCE_WORKER_ENABLED=1");
  }
  return Object.freeze({
    owner: targetCapabilityEnabled
      ? requireScheduleOwner("person-duplicate-judge")
      : compatibilityWorkerEnabled ? "person-duplicate-judge-worker" : ""
  });
}

function validateWikiLintWorkerOwnershipConfig({
  compatibilityWorkerEnabled = true,
  targetCapabilityEnabled = false,
  maintenanceWorkerEnabled = false
} = {}) {
  if (compatibilityWorkerEnabled && targetCapabilityEnabled) {
    throw new Error("Duplicate wiki lint scheduler owners: wiki-lint-worker and knowledge-maintenance-worker");
  }
  if (targetCapabilityEnabled && !maintenanceWorkerEnabled) {
    throw new Error("KNOWLEDGE_MAINTENANCE_WIKI_LINT_ENABLED=1 requires KNOWLEDGE_MAINTENANCE_WORKER_ENABLED=1");
  }
  return Object.freeze({
    owner: targetCapabilityEnabled
      ? requireJobOwner("wiki-lint")
      : compatibilityWorkerEnabled ? "wiki-lint-worker" : ""
  });
}

function validateServerJobOwnershipConfig({
  serverRecoveryMode = "legacy",
  ingestEnabled = true,
  ingestMode = "legacy",
  contentWorkerEnabled = false,
  maintenanceJobWorkerEnabled = false
} = {}) {
  const serverTypes = new Set(resolveServerResumableJobTypes(serverRecoveryMode));
  const claimants = [];
  if (ingestEnabled && ingestMode === "content-worker") {
    claimants.push(...serverJobClaims(["entry-regenerate", "meeting-prep", "meeting-sum"]));
  }
  if (ingestEnabled && ingestMode === "knowledge-maintenance-worker") {
    claimants.push([requireJobOwner("wiki-lint-research"), "wiki-lint-research"]);
  }
  if (contentWorkerEnabled) claimants.push(...serverJobClaims(["entry-regenerate", "meeting-prep", "meeting-sum"]));
  if (maintenanceJobWorkerEnabled) claimants.push([requireJobOwner("wiki-lint-research"), "wiki-lint-research"]);
  for (const [owner, type] of claimants) {
    if (serverTypes.has(type)) throw new Error(`Duplicate ${type} claim owners: wiki-api and ${owner}`);
  }
  return Object.freeze({ serverRecoveryMode, serverTypes: Object.freeze([...serverTypes]) });
}

function validateMaintenanceSchedulerOwnershipConfig({
  serverSchedulersEnabled = true,
  maintenanceSchedulerWorkerEnabled = false
} = {}) {
  if (serverSchedulersEnabled && maintenanceSchedulerWorkerEnabled) {
    throw new Error("Duplicate maintenance scheduler owners: wiki-api and knowledge-maintenance-worker");
  }
  return Object.freeze({
    owner: maintenanceSchedulerWorkerEnabled
      ? requireScheduleOwner("content-relation-projection")
      : serverSchedulersEnabled ? API_OWNER : ""
  });
}

function validateBatchIngestOwnershipConfig({
  serverQueueEnabled = true,
  contentQueueEnabled = false,
  contentWorkerActive = false
} = {}) {
  if (serverQueueEnabled && contentQueueEnabled) {
    throw new Error("Duplicate batch ingest queue owners: wiki-api and content-worker");
  }
  if (contentQueueEnabled && !contentWorkerActive) {
    throw new Error("CONTENT_BATCH_INGEST_QUEUE_ENABLED=1 requires an active content-worker");
  }
  return Object.freeze({
    owner: contentQueueEnabled ? requireScheduleOwner("batch-ingest-drain") : serverQueueEnabled ? API_OWNER : ""
  });
}

function serverJobClaims(types) {
  return types.map((type) => [requireJobOwner(type), type]);
}

function requireEntrypointOwner(entrypoint) {
  const owner = RUNTIME_CATALOG.ownerOfEntrypoint(entrypoint);
  if (!owner) throw new Error(`Runtime catalog does not own entrypoint ${entrypoint}`);
  return owner;
}

function requireEntrypoint(entrypoint, expectedOwner) {
  const owner = requireEntrypointOwner(entrypoint);
  if (owner !== expectedOwner) throw new Error(`Runtime catalog assigned ${entrypoint} to ${owner}`);
  return entrypoint;
}

function requireJobOwner(type) {
  const owner = RUNTIME_CATALOG.ownerOfJobType(type);
  if (!owner) throw new Error(`Runtime catalog does not own job type ${type}`);
  return owner;
}

function requireScheduleOwner(task) {
  const owner = RUNTIME_CATALOG.ownerOfScheduledTask(task);
  if (!owner) throw new Error(`Runtime catalog does not own scheduled task ${task}`);
  return owner;
}

module.exports = {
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
};
