"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { composeApplicationModules } = require("../core/application-composition.js");
const {
  REPORTING_MODULE_CAPABILITIES,
  createReportingModule
} = require("../report/module.js");
const {
  WEEKLY_FINANCING_DELIVERY_JOB_TYPE
} = require("../weekly-financing/weekly-financing-delivery-job.js");
const {
  MONTHLY_FINANCING_DELIVERY_JOB_TYPE
} = require("../financing-trends/monthly-financing-delivery-job.js");
const {
  WEEKLY_FINANCING_GENERATE_JOB_TYPE,
  WEEKLY_FINANCING_RESEARCH_JOB_TYPE
} = require("../weekly-financing/weekly-financing-generation-job.js");
const { createWeeklyFinancingJobContract } = require("../weekly-financing/public.js");
const {
  FINANCING_REPORT_SCHEDULED_JOB_TYPE
} = require("../financing-trends/financing-report-scheduled-job.js");

test("reporting module owns weekly and monthly delivery runners", async () => {
  const calls = [];
  const capability = REPORTING_MODULE_CAPABILITIES;
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.WEEKLY_DELIVERY]: async (message) => {
        calls.push(["weekly", message]);
        return { ok: true };
      },
      [capability.MONTHLY_DELIVERY]: async (message) => {
        calls.push(["monthly", message]);
        return { ok: true };
      },
      [capability.WEEKLY_FINANCING_GENERATION]: weeklyFinancingPort(calls),
      [capability.SCHEDULED_REPORT_EXECUTION]: {
        execute: async (message) => {
          calls.push(["scheduled", message]);
          return { ok: true };
        }
      },
      [capability.RETRY_POLICY]: { maxAttempts: 1 }
    },
    modules: [createReportingModule({
      weeklyFinancingJobContract: createWeeklyFinancingJobContract()
    })]
  });
  const service = catalog.getCapability(capability.RUNNER);

  assert.deepEqual(service.jobTypes, [
    WEEKLY_FINANCING_DELIVERY_JOB_TYPE,
    MONTHLY_FINANCING_DELIVERY_JOB_TYPE,
    WEEKLY_FINANCING_GENERATE_JOB_TYPE,
    WEEKLY_FINANCING_RESEARCH_JOB_TYPE,
    FINANCING_REPORT_SCHEDULED_JOB_TYPE
  ]);
  await service.createRunner(job(WEEKLY_FINANCING_DELIVERY_JOB_TYPE))({});
  await service.createRunner(job(MONTHLY_FINANCING_DELIVERY_JOB_TYPE))({});
  await service.createRunner(job(WEEKLY_FINANCING_GENERATE_JOB_TYPE))({});
  await service.createRunner(job(WEEKLY_FINANCING_RESEARCH_JOB_TYPE))({});
  await service.createRunner({
    type: FINANCING_REPORT_SCHEDULED_JOB_TYPE,
    payload: { schedule: scheduledReport() }
  })({});
  assert.deepEqual(calls.map(([kind]) => kind), ["weekly", "monthly", "generate", "research", "scheduled"]);
  assert.equal(service.createRunner(job("unknown")), null);
  assert.deepEqual(catalog.describeContracts().map(({ name }) => name), [
    "reporting.financing-report-scheduled-run",
    "reporting.monthly-financing-email-delivery",
    "reporting.weekly-financing-email-delivery",
    "reporting.weekly-financing-generate",
    "reporting.weekly-financing-research"
  ]);
});

test("reporting module exposes Entry PDF rendering as a read-only contract role", async () => {
  const calls = [];
  const capability = REPORTING_MODULE_CAPABILITIES;
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.ENTRY_PDF_RENDERER]: {
        renderEntryPdf: async (entryId) => {
          calls.push(entryId);
          return { ok: true, filename: `${entryId}.pdf` };
        }
      }
    },
    modules: [createReportingModule({ role: "entry-pdf" })]
  });

  const result = await catalog.executeContract({
    kind: "query",
    name: "reporting.entry-pdf.render",
    version: 1,
    message: { entryId: "entry_1" }
  });

  assert.deepEqual(result, { ok: true, filename: "entry_1.pdf" });
  assert.deepEqual(calls, ["entry_1"]);
});

test("reporting API role owns weekly financing query and command contracts", async () => {
  const calls = [];
  const capability = REPORTING_MODULE_CAPABILITIES;
  const weekly = {
    getStatus: async (message) => calls.push(["status", message]),
    generateDigest: async (message) => calls.push(["generate", message]),
    runResearchForDigest: async (message) => calls.push(["research", message]),
    sendExistingDigestEmail: async (message) => calls.push(["send", message]),
    listEmailSubscriptions: async () => calls.push(["list"]),
    subscribeEmail: async (message) => calls.push(["subscribe", message]),
    unsubscribeEmail: async (message) => calls.push(["unsubscribe", message])
  };
  const queued = [];
  const entityWatch = {
    list: async (actor) => calls.push(["watch-list", actor]),
    readFeed: async (actor, options) => calls.push(["watch-feed", actor, options]),
    subscribe: async (message) => calls.push(["watch-subscribe", message]),
    unsubscribe: async (message) => calls.push(["watch-unsubscribe", message]),
    markSeen: async (message) => calls.push(["watch-seen", message])
  };
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.ENTRY_PDF_RENDERER]: { renderEntryPdf: async () => ({ ok: true }) },
      [capability.ENTITY_WATCH]: entityWatch,
      [capability.JOB_ENQUEUE]: async (jobId, metadata) => {
        queued.push({ jobId, metadata });
        return { ok: true, accepted: true, jobId, status: "queued" };
      },
      [capability.WEEKLY_FINANCING]: weekly
    },
    modules: [createReportingModule({
      role: "api",
      weeklyFinancingJobContract: createWeeklyFinancingJobContract()
    })]
  });

  for (const request of [
    ["query", "reporting.entity-watch.list", { actor: "admin" }],
    ["query", "reporting.entity-watch.feed", { actor: "admin", options: { limit: 10 } }],
    ["command", "reporting.entity-watch.subscribe", { actor: "admin", refId: "entry_1" }],
    ["command", "reporting.entity-watch.unsubscribe", { actor: "admin", refId: "entry_1" }],
    ["command", "reporting.entity-watch.seen", { actor: "admin" }],
    ["query", "reporting.weekly-financing.status", { limit: 5 }],
    ["command", "reporting.weekly-financing.generate", { from: "2026-10-01" }],
    ["command", "reporting.weekly-financing.research", { id: "weekly_1" }],
    ["command", "reporting.weekly-financing.send", { id: "weekly_1" }],
    ["query", "reporting.weekly-financing.subscriptions", {}],
    ["command", "reporting.weekly-financing.subscribe", { email: "a@example.com" }],
    ["command", "reporting.weekly-financing.unsubscribe", { email: "a@example.com" }]
  ]) {
    await catalog.executeContract({
      kind: request[0], name: request[1], version: 1, message: request[2]
    });
  }

  assert.deepEqual(calls.map(([method]) => method), [
    "watch-list", "watch-feed", "watch-subscribe", "watch-unsubscribe", "watch-seen",
    "status", "send", "list", "subscribe", "unsubscribe"
  ]);
  assert.deepEqual(queued.map(({ metadata }) => metadata.type), [
    WEEKLY_FINANCING_GENERATE_JOB_TYPE,
    WEEKLY_FINANCING_RESEARCH_JOB_TYPE
  ]);
  assert.equal(queued[0].metadata.payload.runResearch, false);
  assert.equal(queued[1].metadata.payload.runResearch, true);
  assert.match(queued[0].jobId, /^job_weekly_financing_generate_compare_/);
});

test("reporting module rejects unknown runtime roles", () => {
  assert.throws(() => createReportingModule({ role: "unknown" }), /Unknown reporting module role/);
});

function job(type) {
  return {
    type,
    payload: { entryId: "entry_1", entryRevision: 2, eventId: "event_1" }
  };
}

function scheduledReport() {
  return {
    key: "monthly:ai:2026-10-01",
    kind: "monthly",
    variant: "ai",
    title: "AI 月报",
    from: "2026-09-01",
    to: "2026-10-01"
  };
}

function weeklyFinancingPort(calls = []) {
  return {
    getStatus: async () => ({ ok: true }),
    generateDigest: async (message) => {
      calls.push(["generate", message]);
      return { ok: true, digestId: "weekly_1", outputDir: "/tmp/weekly_1" };
    },
    runResearchForDigest: async (message) => {
      calls.push(["research", message]);
      return { ok: true, digestId: "weekly_1", outputDir: "/tmp/weekly_1" };
    },
    sendExistingDigestEmail: async () => ({ ok: true }),
    listEmailSubscriptions: async () => [],
    subscribeEmail: async () => ({ ok: true }),
    unsubscribeEmail: async () => ({ ok: true })
  };
}
