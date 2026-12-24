"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPostgresFinancingReportScheduleManifestStore
} = require("../storage/postgres/reporting/postgres-financing-report-schedule-manifest-store.js");

const JOB = Object.freeze({
  key: "monthly:ai:2026-10-01",
  kind: "monthly",
  variant: "ai",
  title: "AI 月报",
  from: "2026-09-01",
  to: "2026-10-01"
});

test("report schedule manifest store claims a run with an expiring fenced lease", async () => {
  const calls = [];
  const store = createPostgresFinancingReportScheduleManifestStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [row({
        schedule_key: params[0],
        worker_id: params[6],
        lease_token: params[7],
        started_at: params[8]
      })] };
    }
  });

  const result = await store.claimRun({
    job: JOB,
    workerId: "report-worker-1",
    leaseToken: "lease-1",
    leaseMs: 60_000,
    now: "2026-10-01T02:00:00.000Z"
  });

  assert.equal(result.claimed, true);
  assert.equal(result.run.scheduleKey, JOB.key);
  assert.equal(result.run.attemptCount, 1);
  assert.match(calls[0].sql, /ON CONFLICT \(schedule_key\)/);
  assert.match(calls[0].sql, /status <> 'completed'/);
  assert.match(calls[0].sql, /lease_expires_at <=/);
});

test("report schedule manifest store reports an existing completed owner without reclaiming", async () => {
  let call = 0;
  const store = createPostgresFinancingReportScheduleManifestStore({
    query: async () => {
      call += 1;
      return call === 1 ? { rows: [] } : { rows: [row({ status: "completed" })] };
    }
  });

  const result = await store.claimRun({
    job: JOB,
    workerId: "report-worker-2",
    leaseToken: "lease-2",
    leaseMs: 60_000,
    now: "2026-10-01T02:00:00.000Z"
  });

  assert.equal(result.claimed, false);
  assert.equal(result.run.status, "completed");
});

test("report schedule manifest store fences renew and terminal transitions by live token", async () => {
  const calls = [];
  const store = createPostgresFinancingReportScheduleManifestStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [row({
        schedule_key: params[0],
        status: sql.includes("SET status") ? params[3] : "running",
        checkpoint: sql.includes("SET status") ? JSON.parse(params[4]) : {},
        lease_token: params[2]
      })] };
    }
  });

  const renewed = await store.renewRun({
    scheduleKey: JOB.key,
    workerId: "report-worker-1",
    leaseToken: "lease-1",
    leaseMs: 60_000,
    now: "2026-10-01T02:01:00.000Z"
  });
  const completed = await store.completeRun({
    scheduleKey: JOB.key,
    workerId: "report-worker-1",
    leaseToken: "lease-1",
    checkpoint: { entryId: "monthly_ai" },
    now: "2026-10-01T02:02:00.000Z"
  });

  assert.equal(renewed.renewed, true);
  assert.equal(completed.applied, true);
  assert.deepEqual(completed.run.checkpoint, { entryId: "monthly_ai" });
  assert.match(calls[0].sql, /lease_expires_at > \$4/);
  assert.match(calls[1].sql, /lease_expires_at > \$7/);
});

function row(overrides = {}) {
  return {
    schedule_key: JOB.key,
    report_kind: JOB.kind,
    variant: JOB.variant,
    title: JOB.title,
    from_date: JOB.from,
    to_date: JOB.to,
    status: "running",
    attempt_count: 1,
    worker_id: "report-worker-1",
    lease_token: "lease-1",
    lease_expires_at: "2026-10-01T03:00:00.000Z",
    checkpoint: {},
    last_error: "",
    started_at: "2026-10-01T02:00:00.000Z",
    finished_at: null,
    created_at: "2026-10-01T02:00:00.000Z",
    updated_at: "2026-10-01T02:00:00.000Z",
    ...overrides
  };
}
