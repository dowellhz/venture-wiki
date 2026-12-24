"use strict";

const { defineApplicationModule } = require("../core/application-module.js");
const {
  MONTHLY_FINANCING_DELIVERY_JOB_TYPE,
  runMonthlyFinancingDeliveryJob
} = require("../financing-trends/monthly-financing-delivery-job.js");
const {
  FINANCING_REPORT_SCHEDULED_JOB_TYPE,
  createFinancingReportScheduledJobRunner
} = require("../financing-trends/financing-report-scheduled-job.js");

const REPORTING_MODULE_CAPABILITIES = Object.freeze({
  ENTITY_WATCH: "reporting.entity-watch",
  ENTRY_PDF_RENDERER: "reporting.entry-pdf-renderer",
  ENTRY_PDF_SERVICE: "reporting.entry-pdf-service",
  JOB_ENQUEUE: "reporting.job-enqueue",
  WEEKLY_FINANCING: "reporting.weekly-financing",
  WEEKLY_FINANCING_GENERATION: "reporting.weekly-financing-generation",
  MONTHLY_DELIVERY: "reporting.delivery.monthly",
  SCHEDULED_REPORT_EXECUTION: "reporting.scheduled-report-execution",
  RETRY_POLICY: "reporting.delivery.retry-policy",
  RUNNER: "reporting.delivery.runner",
  WEEKLY_DELIVERY: "reporting.delivery.weekly"
});

function createReportingModule({ role = "delivery", weeklyFinancingJobContract = null } = {}) {
  if (role === "api") return createApiReportingModule(weeklyFinancingJobContract);
  if (role === "entry-pdf") return createEntryPdfReportingModule();
  if (role !== "delivery") throw new Error(`Unknown reporting module role: ${role}`);
  const capability = REPORTING_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "reporting",
    version: "1",
    requires: [
      capability.WEEKLY_DELIVERY,
      capability.MONTHLY_DELIVERY,
      capability.WEEKLY_FINANCING_GENERATION,
      capability.SCHEDULED_REPORT_EXECUTION
    ],
    optional: [capability.RETRY_POLICY],
    provides: [capability.RUNNER],
    contracts: [
      { kind: "worker", name: "reporting.weekly-financing-email-delivery", version: 1, role: "runs" },
      { kind: "worker", name: "reporting.monthly-financing-email-delivery", version: 1, role: "runs" },
      { kind: "worker", name: "reporting.weekly-financing-generate", version: 1, role: "runs" },
      { kind: "worker", name: "reporting.weekly-financing-research", version: 1, role: "runs" },
      { kind: "worker", name: "reporting.financing-report-scheduled-run", version: 1, role: "runs" }
    ],
    create: (context) => {
      const {
        WEEKLY_FINANCING_DELIVERY_JOB_TYPE,
        WEEKLY_FINANCING_GENERATE_JOB_TYPE,
        WEEKLY_FINANCING_RESEARCH_JOB_TYPE,
        createWeeklyFinancingJobRunner,
        runWeeklyFinancingDeliveryJob
      } = assertWeeklyFinancingJobContract(weeklyFinancingJobContract, "delivery");
      const retryPolicy = context[capability.RETRY_POLICY] || {};
      const weeklyDeliver = context[capability.WEEKLY_DELIVERY];
      const monthlyDeliver = context[capability.MONTHLY_DELIVERY];
      const weeklyJobRunner = createWeeklyFinancingJobRunner({
        weeklyFinancingService: context[capability.WEEKLY_FINANCING_GENERATION]
      });
      const scheduledJobRunner = createFinancingReportScheduledJobRunner({
        executor: context[capability.SCHEDULED_REPORT_EXECUTION]
      });
      const jobTypes = [
        WEEKLY_FINANCING_DELIVERY_JOB_TYPE,
        MONTHLY_FINANCING_DELIVERY_JOB_TYPE,
        WEEKLY_FINANCING_GENERATE_JOB_TYPE,
        WEEKLY_FINANCING_RESEARCH_JOB_TYPE,
        FINANCING_REPORT_SCHEDULED_JOB_TYPE
      ];
      const service = Object.freeze({
        jobTypes: Object.freeze(jobTypes),
        createRunner(job) {
          if (job?.type === WEEKLY_FINANCING_DELIVERY_JOB_TYPE) {
            return (executionContext) => runWeeklyFinancingDeliveryJob({
              job, deliver: weeklyDeliver, context: executionContext, retryPolicy
            });
          }
          if (job?.type === MONTHLY_FINANCING_DELIVERY_JOB_TYPE) {
            return (executionContext) => runMonthlyFinancingDeliveryJob({
              job, deliver: monthlyDeliver, context: executionContext, retryPolicy
            });
          }
          return weeklyJobRunner(job) || scheduledJobRunner(job);
        }
      });
      return {
        capabilities: { [capability.RUNNER]: service },
        contributions: {
          workers: service.jobTypes.map((jobType) => ({ jobType, service }))
        }
      };
    }
  });
}

function createApiReportingModule(weeklyFinancingJobContract) {
  const capability = REPORTING_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "reporting",
    version: "1",
    requires: [
      capability.ENTRY_PDF_RENDERER,
      capability.ENTITY_WATCH,
      capability.JOB_ENQUEUE,
      capability.WEEKLY_FINANCING
    ],
    provides: [capability.ENTRY_PDF_SERVICE],
    contracts: [
      contract("query", "reporting.entry-pdf.render"),
      contract("query", "reporting.entity-watch.list"),
      contract("query", "reporting.entity-watch.feed"),
      contract("command", "reporting.entity-watch.subscribe"),
      contract("command", "reporting.entity-watch.unsubscribe"),
      contract("command", "reporting.entity-watch.seen"),
      contract("query", "reporting.weekly-financing.status"),
      contract("command", "reporting.weekly-financing.generate"),
      contract("command", "reporting.weekly-financing.research"),
      contract("command", "reporting.weekly-financing.send"),
      contract("query", "reporting.weekly-financing.subscriptions"),
      contract("command", "reporting.weekly-financing.subscribe"),
      contract("command", "reporting.weekly-financing.unsubscribe")
    ],
    create: (context) => {
      const { prepareWeeklyFinancingJob } = assertWeeklyFinancingJobContract(weeklyFinancingJobContract, "api");
      const renderer = assertEntryPdfRenderer(context[capability.ENTRY_PDF_RENDERER]);
      const entityWatch = assertEntityWatchPort(context[capability.ENTITY_WATCH]);
      const enqueueJob = assertJobEnqueue(context[capability.JOB_ENQUEUE]);
      const weekly = assertWeeklyFinancingPort(context[capability.WEEKLY_FINANCING]);
      const service = Object.freeze({
        renderEntryPdf: (message = {}) => renderer.renderEntryPdf(message.entryId),
        listEntityWatches: (message = {}) => entityWatch.list(message.actor),
        readEntityWatchFeed: (message = {}) => entityWatch.readFeed(message.actor, message.options),
        subscribeEntityWatch: (message) => entityWatch.subscribe(message),
        unsubscribeEntityWatch: (message) => entityWatch.unsubscribe(message),
        markEntityWatchSeen: (message) => entityWatch.markSeen(message),
        getWeeklyFinancingStatus: (message) => weekly.getStatus(message),
        generateWeeklyFinancing: (message) => enqueueWeeklyJob("generate", message),
        researchWeeklyFinancing: (message) => enqueueWeeklyJob("research", message),
        sendWeeklyFinancing: (message) => weekly.sendExistingDigestEmail(message),
        listWeeklyFinancingSubscriptions: () => weekly.listEmailSubscriptions(),
        subscribeWeeklyFinancing: (message) => weekly.subscribeEmail(message),
        unsubscribeWeeklyFinancing: (message) => weekly.unsubscribeEmail(message)
      });
      async function enqueueWeeklyJob(action, message = {}) {
        const prepared = prepareWeeklyFinancingJob(action, message);
        if (!prepared.ok) return prepared;
        const queued = await enqueueJob(prepared.jobId, {
          type: prepared.type,
          payload: prepared.payload,
          retryFailed: prepared.retryFailed,
          maxFailedRetries: prepared.maxFailedRetries
        });
        return {
          ...queued,
          operationId: queued?.jobId || prepared.jobId,
          statusUrl: `/api/jobs/status?jobId=${encodeURIComponent(queued?.jobId || prepared.jobId)}`
        };
      }
      return {
        capabilities: { [capability.ENTRY_PDF_SERVICE]: service },
        contractHandlers: [
          handler("query", "reporting.entry-pdf.render", service.renderEntryPdf),
          handler("query", "reporting.entity-watch.list", service.listEntityWatches),
          handler("query", "reporting.entity-watch.feed", service.readEntityWatchFeed),
          handler("command", "reporting.entity-watch.subscribe", service.subscribeEntityWatch),
          handler("command", "reporting.entity-watch.unsubscribe", service.unsubscribeEntityWatch),
          handler("command", "reporting.entity-watch.seen", service.markEntityWatchSeen),
          handler("query", "reporting.weekly-financing.status", service.getWeeklyFinancingStatus),
          handler("command", "reporting.weekly-financing.generate", service.generateWeeklyFinancing),
          handler("command", "reporting.weekly-financing.research", service.researchWeeklyFinancing),
          handler("command", "reporting.weekly-financing.send", service.sendWeeklyFinancing),
          handler("query", "reporting.weekly-financing.subscriptions", service.listWeeklyFinancingSubscriptions),
          handler("command", "reporting.weekly-financing.subscribe", service.subscribeWeeklyFinancing),
          handler("command", "reporting.weekly-financing.unsubscribe", service.unsubscribeWeeklyFinancing)
        ]
      };
    }
  });
}

function createEntryPdfReportingModule() {
  const capability = REPORTING_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "reporting",
    version: "1",
    requires: [capability.ENTRY_PDF_RENDERER],
    provides: [capability.ENTRY_PDF_SERVICE],
    contracts: [
      { kind: "query", name: "reporting.entry-pdf.render", version: 1, role: "handles" }
    ],
    create: (context) => {
      const renderer = context[capability.ENTRY_PDF_RENDERER];
      if (typeof renderer?.renderEntryPdf !== "function") {
        throw new Error("Reporting entry PDF renderer unavailable");
      }
      const service = Object.freeze({
        renderEntryPdf: (message = {}) => renderer.renderEntryPdf(message.entryId)
      });
      return {
        capabilities: { [capability.ENTRY_PDF_SERVICE]: service },
        contractHandlers: [{
          kind: "query",
          name: "reporting.entry-pdf.render",
          version: 1,
          handler: service.renderEntryPdf
        }]
      };
    }
  });
}

function assertEntryPdfRenderer(renderer) {
  if (typeof renderer?.renderEntryPdf !== "function") {
    throw new Error("Reporting entry PDF renderer unavailable");
  }
  return renderer;
}

function assertEntityWatchPort(port) {
  for (const method of ["list", "readFeed", "subscribe", "unsubscribe", "markSeen"]) {
    if (typeof port?.[method] !== "function") {
      throw new Error(`Reporting entity watch port unavailable: ${method}`);
    }
  }
  return port;
}

function assertJobEnqueue(enqueueJob) {
  if (typeof enqueueJob !== "function") {
    throw new Error("Reporting persisted job enqueue unavailable");
  }
  return enqueueJob;
}

function assertWeeklyFinancingPort(port) {
  for (const method of [
    "getStatus",
    "sendExistingDigestEmail",
    "listEmailSubscriptions",
    "subscribeEmail",
    "unsubscribeEmail"
  ]) {
    if (typeof port?.[method] !== "function") {
      throw new Error(`Reporting weekly financing port unavailable: ${method}`);
    }
  }
  return port;
}

function assertWeeklyFinancingJobContract(contract, role) {
  const required = role === "api"
    ? ["prepareWeeklyFinancingJob"]
    : [
        "WEEKLY_FINANCING_DELIVERY_JOB_TYPE",
        "WEEKLY_FINANCING_GENERATE_JOB_TYPE",
        "WEEKLY_FINANCING_RESEARCH_JOB_TYPE",
        "createWeeklyFinancingJobRunner",
        "runWeeklyFinancingDeliveryJob"
      ];
  for (const name of required) {
    const available = name.endsWith("_TYPE")
      ? typeof contract?.[name] === "string"
      : typeof contract?.[name] === "function";
    if (!available) throw new Error(`Weekly financing job contract unavailable: ${name}`);
  }
  return contract;
}

function contract(kind, name) {
  return Object.freeze({ kind, name, version: 1, role: "handles" });
}

function handler(kind, name, contractHandler) {
  return { kind, name, version: 1, handler: contractHandler };
}

module.exports = { REPORTING_MODULE_CAPABILITIES, createReportingModule };
