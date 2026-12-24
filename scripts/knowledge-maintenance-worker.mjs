#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../shared/cli-output.js";

const { writeStdout, writeStderr } = cliOutput;
const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const {
  ensureRuntimeEnvDefault,
  getCrawlerConfig,
  getModelConfig,
  getRawFeishuConnections,
  getRuntimeEnvValue,
  getWebSearchConfig,
  loadEnvFile
} = require("../shared/runtime-config.js");
const {
  createFeishuEntryPublicationNotificationAdapter
} = require("../connectors/feishu/entry-publication-notification-adapter.js");
const {
  getConfiguredFeishuConnectionsForBroadcast,
  getFeishuConfig
} = require("../connectors/feishu/config.js");
const { createFeishuConversationStore } = require("../connectors/feishu/conversation-store.js");
const { broadcastFeishuText } = require("../connectors/feishu/sender.js");
const { composeApplicationModules } = require("../core/application-composition.js");
const { createWorkerHealthStore } = require("../shared/worker-health-store.js");
const {
  createWeeklyFinancingDeliveryEnqueueAdapter
} = require("../weekly-financing/weekly-financing-delivery-job.js");
const {
  createMonthlyFinancingDeliveryEnqueueAdapter
} = require("../financing-trends/monthly-financing-delivery-job.js");
const {
  createInvestorRelationshipSubscription
} = require("../identity/investor-relationship-subscription.js");
const {
  createKnowledgeMaintenanceIdentityRuntime
} = require("./knowledge-maintenance-identity-runtime.js");
const { createIngestWorkerCoreRuntime } = require("./ingest-worker-core-runtime.js");
const {
  createEntryPublicationSubscriptions
} = require("../workflow-runtime/entry-publication-subscriptions.js");
const {
  createEventSubscriptionRegistry
} = require("../workflow-runtime/event-subscription-registry.js");
const {
  createKnowledgeMaintenanceWorkerService
} = require("../workflow-runtime/knowledge-maintenance-worker-service.js");
const {
  createKnowledgeMaintenanceSchedulerRuntime
} = require("./knowledge-maintenance-scheduler-runtime.js");
const {
  createPersonDuplicateAiJudgeService
} = require("../person/services/person-duplicate-ai-judge-service.js");
const {
  createPersonDuplicateMergeService
} = require("../person/services/person-duplicate-merge-service.js");
const {
  createPersonDuplicateJudgeWorkerService
} = require("../person/services/person-duplicate-judge-worker-service.js");
const {
  createPersonDuplicateJudgeSchedulerRuntime
} = require("../person/services/person-duplicate-judge-scheduler-runtime.js");
const { createWikiLintRuntimeFactory } = require("./wiki-lint-worker-runtime.js");
const { createWikiLintSchedulerRuntime } = require("../quality/wiki-lint-scheduler-runtime.js");
const { normalizeWikiLintWorkerTiming } = require("../quality/wiki-lint-worker-schedule.js");
const {
  createPostgresMaintenanceRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  WORKFLOW_RUNTIME_MODULE_CAPABILITIES,
  createWorkflowRuntimeModule
} = require("../workflow-runtime/module.js");
const {
  AUTOMATION_MODULE_CAPABILITIES,
  createAutomationModule
} = require("../automation/module.js");
const {
  readPersonDuplicateReviewState
} = require("../person/services/person-duplicate-review-repository-adapter.js");
await loadEnvFile(path.join(rootDir, ".env"));
ensureRuntimeEnvDefault(
  "POSTGRES_WIKI_POOL_MAX",
  getRuntimeEnvValue("KNOWLEDGE_MAINTENANCE_POSTGRES_POOL_MAX") || "3"
);

const coreRuntime = await createIngestWorkerCoreRuntime({
  dataDir: path.join(rootDir, "data"),
  stateFile: path.join(rootDir, "data/state.json"),
  auditFile: path.join(rootDir, "data/audit-log.jsonl"),
  factories: { createPostgresRuntimeStorage: createPostgresMaintenanceRuntimeStorage }
});
const healthStore = createWorkerHealthStore({
  filePath: path.join(rootDir, "data/knowledge-maintenance-worker-health.json")
});
const store = coreRuntime.postgresWikiStore;
if (!store?.isEnabled?.()) throw new Error("Knowledge maintenance worker requires PostgreSQL");
const outboxEnabled = getRuntimeEnvValue("ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED") === "1";
const schedulerEnabled = getRuntimeEnvValue("KNOWLEDGE_MAINTENANCE_SCHEDULER_WORKER_ENABLED") === "1";
const personDuplicateEnabled = getRuntimeEnvValue("KNOWLEDGE_MAINTENANCE_PERSON_DUPLICATE_ENABLED") === "1";
const wikiLintEnabled = getRuntimeEnvValue("KNOWLEDGE_MAINTENANCE_WIKI_LINT_ENABLED") === "1";
const schedulerRuntime = schedulerEnabled
  ? createKnowledgeMaintenanceSchedulerRuntime({
      postgresWikiStore: store,
      contentRelationRepository: coreRuntime.contentRelationRepository,
      recommendationRepository: coreRuntime.recommendationRepository,
      researchGraphPort: coreRuntime.researchGraphPort,
      appendAuditEvent: coreRuntime.appendAuditEvent,
      signalWithTimeout: coreRuntime.lifecycle.signalWithTimeout,
      logger: createLogger(),
      now: coreRuntime.now
    })
  : null;
const personDuplicateScheduler = personDuplicateEnabled
  ? createPersonDuplicateJudgeSchedulerRuntime({
      workerService: createPersonDuplicateJudgeWorkerService({
        postgresWikiStore: store,
        judgeService: createPersonDuplicateAiJudgeService({
          getModelConfig,
          appendAuditEvent: coreRuntime.appendAuditEvent
        }),
        mergeService: createPersonDuplicateMergeService({
          postgresWikiStore: store,
          appendAuditEvent: coreRuntime.appendAuditEvent
        }),
        appendAuditEvent: coreRuntime.appendAuditEvent
      }),
      readScheduleState: () => readPersonDuplicateReviewState({ store }),
      readConfig: readPersonDuplicateConfig,
      appendAuditEvent: coreRuntime.appendAuditEvent,
      logger: createLogger()
    })
  : null;
const getWikiLintRuntime = wikiLintEnabled ? createWikiLintRuntimeFactory({
  rootDir,
  dataDir: path.join(rootDir, "data"),
  stateFile: path.join(rootDir, "data/state.json"),
  auditFile: path.join(rootDir, "data/audit-log.jsonl"),
  minParsedTextLength: 20,
  companySummarySectionMaxLength: 300,
  remediationMaxPlans: readPositiveIntEnv("WIKI_LINT_REMEDIATION_MAX_PLANS", 5),
  getModelConfig,
  getCrawlerConfig,
  getWebSearchConfig,
  getRuntimeEnvValue,
  readPositiveIntEnv,
  id: coreRuntime.id,
  throwIfAborted: (signal) => signal?.throwIfAborted?.(),
  isAbortError: (error) => coreRuntime.lifecycle.isAbortError?.(error) || error?.name === "AbortError",
  signalWithTimeout: coreRuntime.lifecycle.signalWithTimeout,
  coreRuntime,
  actor: "knowledge-maintenance-worker"
}) : null;
const wikiLintScheduler = wikiLintEnabled ? createWikiLintSchedulerRuntime({
  getRuntime: getWikiLintRuntime,
  readConfig: readWikiLintConfig,
  appendAuditEvent: coreRuntime.appendAuditEvent,
  logger: createLogger()
}) : null;
const {
  entryIdentityProjection: identityProjection,
  investorRelationshipProjection
} = createKnowledgeMaintenanceIdentityRuntime(coreRuntime.identityProjectionStorage);

const subscriptions = outboxEnabled ? createEventSubscriptionRegistry({
  subscriptions: [
    ...createEntryPublicationSubscriptions({
      enqueuePersistedJob: coreRuntime.lifecycle.enqueue,
      appendAuditEvent: coreRuntime.appendAuditEvent,
      notifyEntryPublished: createEntryPublicationNotifier(),
      enqueueWeeklyFinancingDelivery: createWeeklyFinancingDeliveryEnqueue(),
      enqueueMonthlyFinancingDelivery: createMonthlyFinancingDeliveryEnqueue(),
      projectEntryIdentity: identityProjection.projectPublishedEntry
    }),
    createInvestorRelationshipSubscription({
      projectFundingRelationships: investorRelationshipProjection.projectUsCompanyFundingRelationships
    })
  ]
}) : null;
const capability = WORKFLOW_RUNTIME_MODULE_CAPABILITIES;
const automationCapability = AUTOMATION_MODULE_CAPABILITIES;
const maintenanceSchedulers = [
  schedulerRuntime && {
    name: "automation.knowledge-maintenance-scheduler",
    service: schedulerRuntime
  },
  personDuplicateScheduler && {
    name: "automation.person-duplicate-scheduler",
    service: personDuplicateScheduler
  },
  wikiLintScheduler && {
    name: "automation.wiki-lint-scheduler",
    service: wikiLintScheduler
  }
].filter(Boolean);
const outboxStore = outboxEnabled ? coreRuntime.outboxStore : null;
const inboxStore = outboxEnabled ? coreRuntime.inboxStore : null;
if (outboxEnabled && (!outboxStore || !inboxStore)) {
  throw new Error("Knowledge maintenance worker durable event stores are required");
}
const catalog = await composeApplicationModules({
  capabilities: {
    ...(outboxEnabled ? {
      [capability.OUTBOX]: outboxStore,
      [capability.INBOX]: inboxStore,
      [capability.SUBSCRIPTIONS]: subscriptions,
      [capability.CONFIG]: {
        retryPolicy: {
          maxAttempts: readBoundedInt("OUTBOX_MAX_ATTEMPTS", 5, 1, 100),
          baseDelayMs: readBoundedInt("OUTBOX_RETRY_BASE_MS", 1_000, 0, 86_400_000),
          maxDelayMs: readBoundedInt("OUTBOX_RETRY_MAX_MS", 300_000, 0, 86_400_000)
        }
      }
    } : {}),
    [capability.LOGGER]: createLogger(),
    ...(maintenanceSchedulers.length ? {
      [automationCapability.MAINTENANCE_SCHEDULERS]: maintenanceSchedulers
    } : {})
  },
  modules: [
    ...(outboxEnabled ? [createWorkflowRuntimeModule()] : []),
    ...(maintenanceSchedulers.length ? [createAutomationModule()] : [])
  ]
});
const dispatcher = outboxEnabled ? catalog.getCapability(capability.DISPATCHER) : null;
const automationService = maintenanceSchedulers.length
  ? catalog.getCapability(automationCapability.SERVICE)
  : null;
const worker = outboxEnabled ? createKnowledgeMaintenanceWorkerService({
  dispatcher,
  workerId: `knowledge-maintenance-${process.pid}`,
  pollMs: readBoundedInt("KNOWLEDGE_MAINTENANCE_POLL_MS", 5_000, 100, 300_000),
  batchSize: readBoundedInt("KNOWLEDGE_MAINTENANCE_OUTBOX_BATCH_SIZE", 50, 1, 500),
  leaseMs: readBoundedInt("KNOWLEDGE_MAINTENANCE_OUTBOX_LEASE_MS", 30_000, 1_000, 900_000),
  logger: createLogger(),
  healthStore,
  closeResources: async () => {
    await catalog.dispose();
    await store.close?.();
  },
  exit: (code) => { process.exitCode = code; }
}) : null;

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.on("uncaughtException", (error) => handleFatal("uncaughtException", error));
process.on("unhandledRejection", (error) => handleFatal("unhandledRejection", error));

if (!outboxEnabled && !schedulerEnabled && !personDuplicateEnabled && !wikiLintEnabled) {
  throw new Error("Knowledge maintenance worker has no enabled runtime capability");
}
await automationService?.startMaintenanceSchedulers();
if (outboxEnabled) await worker.start();
else createLogger().info("outbox dispatcher disabled; scheduler-only mode");

function readBoundedInt(name, fallback, minimum, maximum) {
  const value = Number(getRuntimeEnvValue(name));
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : fallback;
}

function readPositiveIntEnv(name, fallback) {
  return readBoundedInt(name, fallback, 1, Number.MAX_SAFE_INTEGER);
}

async function readWikiLintConfig() {
  await loadEnvFile(path.join(rootDir, ".env"), { override: true });
  const timing = normalizeWikiLintWorkerTiming({
    readEnv: getRuntimeEnvValue,
    readPositiveInt: readPositiveIntEnv
  });
  const remediate = getRuntimeEnvValue("WIKI_LINT_WORKER_REMEDIATE");
  const remediationAutoApply = getRuntimeEnvValue("WIKI_LINT_WORKER_REMEDIATION_AUTO_APPLY");
  return {
    enabled: getRuntimeEnvValue("KNOWLEDGE_MAINTENANCE_WIKI_LINT_ENABLED") === "1",
    ...timing,
    actor: "Wiki 健康清洗后台",
    ...(remediate ? { remediate: remediate !== "0" } : {}),
    ...(remediationAutoApply ? { remediationAutoApply: remediationAutoApply === "1" } : {})
  };
}

async function readPersonDuplicateConfig() {
  await loadEnvFile(path.join(rootDir, ".env"), { override: true });
  return {
    enabled: getRuntimeEnvValue("KNOWLEDGE_MAINTENANCE_PERSON_DUPLICATE_ENABLED") === "1",
    runOnStart: getRuntimeEnvValue("PERSON_DUPLICATE_JUDGE_WORKER_RUN_ON_START") !== "0",
    intervalMs: readBoundedInt("PERSON_DUPLICATE_JUDGE_WORKER_INTERVAL_MS", 24 * 60 * 60 * 1000, 1_000, 31 * 24 * 60 * 60 * 1000),
    pollMs: readBoundedInt("PERSON_DUPLICATE_JUDGE_WORKER_POLL_MS", 10 * 60 * 1000, 1_000, 24 * 60 * 60 * 1000),
    startDelayMs: readBoundedInt("PERSON_DUPLICATE_JUDGE_WORKER_START_DELAY_MS", 30_000, 1, 24 * 60 * 60 * 1000),
    maxPairs: readBoundedInt("PERSON_DUPLICATE_JUDGE_WORKER_MAX_PAIRS", 50, 1, 10_000),
    storeResultLimit: readBoundedInt("PERSON_DUPLICATE_JUDGE_WORKER_STORE_RESULT_LIMIT", 100, 1, 10_000),
    autoApplyEnabled: getRuntimeEnvValue("PERSON_DUPLICATE_JUDGE_WORKER_AUTO_APPLY_ENABLED") === "1",
    autoApplyThreshold: readThreshold("PERSON_DUPLICATE_JUDGE_WORKER_AUTO_APPLY_THRESHOLD", 0.9)
  };
}

function readThreshold(name, fallback) {
  const value = Number(getRuntimeEnvValue(name));
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
}

function createEntryPublicationNotifier() {
  if (getRuntimeEnvValue("FEISHU_ENTRY_EVENT_NOTIFY") !== "1") return null;
  const conversationStore = createFeishuConversationStore({ cwd: rootDir });
  return createFeishuEntryPublicationNotificationAdapter({
    broadcastText: (options) => {
      const connections = getRawFeishuConnections();
      return broadcastFeishuText({
        ...options,
        connections: getConfiguredFeishuConnectionsForBroadcast(connections),
        getConfig: (configOptions) => getFeishuConfig({ ...configOptions, connections }),
        getLastReceiveTarget: conversationStore.getLastReceiveTarget,
        fetchImpl: globalThis.fetch,
        appendAuditEvent: coreRuntime.appendAuditEvent
      });
    }
  });
}

function createWeeklyFinancingDeliveryEnqueue() {
  if (getRuntimeEnvValue("WEEKLY_FINANCING_DURABLE_DELIVERY_ENABLED") !== "1") return null;
  return createWeeklyFinancingDeliveryEnqueueAdapter({
    enqueuePersistedJob: coreRuntime.lifecycle.enqueue,
    appendAuditEvent: coreRuntime.appendAuditEvent
  });
}

function createMonthlyFinancingDeliveryEnqueue() {
  if (getRuntimeEnvValue("MONTHLY_FINANCING_DURABLE_DELIVERY_ENABLED") !== "1") return null;
  return createMonthlyFinancingDeliveryEnqueueAdapter({
    enqueuePersistedJob: coreRuntime.lifecycle.enqueue,
    appendAuditEvent: coreRuntime.appendAuditEvent
  });
}

function createLogger() {
  return {
    info: (message) => writeStdout(`[knowledge-maintenance-worker] ${new Date().toISOString()} ${message}`),
    error: (message, detail = "") => writeStderr(`[knowledge-maintenance-worker] ${message}`, detail)
  };
}

function report(error) {
  writeStderr("[knowledge-maintenance-worker]", error?.stack || error?.message || error);
}

function handleFatal(reason, error) {
  report(error);
  shutdown(reason, 1).catch(report);
}

async function shutdown(reason, exitCode = 0) {
  if (outboxEnabled) return worker.shutdown(reason, { exitCode });
  await catalog.dispose();
  await store.close?.();
  process.exitCode = exitCode;
}
