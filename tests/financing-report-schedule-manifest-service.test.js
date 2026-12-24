"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFinancingReportScheduleManifestService
} = require("../financing-trends/financing-report-schedule-manifest-service.js");

test("report schedule manifest service claims, renews and completes one stable schedule key", async () => {
  const calls = [];
  const repository = createRepository(calls);
  const service = createFinancingReportScheduleManifestService({
    repository,
    workerId: "report-delivery-1",
    leaseMs: 60_000,
    now: () => new Date("2026-10-01T02:00:00.000Z"),
    createLeaseToken: () => "lease-token"
  });
  const job = { key: "weekly:2026-10-05", kind: "weekly", from: "2026-09-28", to: "2026-10-04" };

  const claimed = await service.claim(job);
  const renewed = await service.renew(job.key, claimed.leaseToken);
  const completed = await service.complete(job.key, claimed.leaseToken, { variants: ["cn", "ai"] });

  assert.equal(claimed.ok, true);
  assert.equal(claimed.claimed, true);
  assert.equal(renewed.ok, true);
  assert.equal(completed.ok, true);
  assert.deepEqual(calls.map((call) => call.method), ["claim", "renew", "complete"]);
  assert.equal(calls[0].args.leaseToken, "lease-token");
  assert.deepEqual(calls[2].args.checkpoint, { variants: ["cn", "ai"] });
});

test("report schedule manifest service projects durable runs into scheduler compatibility state", async () => {
  const service = createFinancingReportScheduleManifestService({
    repository: {
      ...createRepository([]),
      readRuns: async () => [{
        scheduleKey: "monthly:ai:2026-10-01",
        kind: "monthly",
        variant: "ai",
        status: "completed",
        from: "2026-09-01",
        to: "2026-10-01",
        title: "AI 月报",
        startedAt: "2026-10-01T02:00:00.000Z",
        finishedAt: "2026-10-01T02:10:00.000Z",
        lastError: ""
      }]
    },
    workerId: "report-delivery-1"
  });

  const state = await service.readScheduleState(["monthly:ai:2026-10-01"]);

  assert.equal(state.lastRuns["monthly:ai:2026-10-01"].status, "completed");
  assert.equal(state.lastRuns["monthly:ai:2026-10-01"].variant, "ai");
});

test("report schedule manifest service retains lease conflicts as typed Results", async () => {
  const service = createFinancingReportScheduleManifestService({
    repository: {
      ...createRepository([]),
      claimRun: async () => ({ claimed: false, run: { status: "running" } }),
      renewRun: async () => ({ renewed: false })
    },
    workerId: "report-delivery-2",
    createLeaseToken: () => "lease-token"
  });

  const claimed = await service.claim({ key: "weekly:2026-10-05", kind: "weekly", from: "2026-09-28", to: "2026-10-04" });
  const renewed = await service.renew("weekly:2026-10-05", "lease-token");

  assert.equal(claimed.ok, true);
  assert.equal(claimed.claimed, false);
  assert.equal(claimed.reason, "running");
  assert.equal(renewed.ok, false);
  assert.match(renewed.error, /lease lost/);
});

function createRepository(calls) {
  return {
    readRuns: async () => [],
    claimRun: async (args) => {
      calls.push({ method: "claim", args });
      return { claimed: true, run: { scheduleKey: args.job.key, status: "running" } };
    },
    renewRun: async (args) => {
      calls.push({ method: "renew", args });
      return { renewed: true, run: { scheduleKey: args.scheduleKey, status: "running" } };
    },
    completeRun: async (args) => {
      calls.push({ method: "complete", args });
      return { applied: true, run: { scheduleKey: args.scheduleKey, status: "completed" } };
    },
    failRun: async (args) => {
      calls.push({ method: "fail", args });
      return { applied: true, run: { scheduleKey: args.scheduleKey, status: "failed" } };
    }
  };
}
