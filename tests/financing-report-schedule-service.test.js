const test = require("node:test");
const assert = require("node:assert/strict");

const {
  collectDueFinancingReportJobs,
  dateWindow,
  normalizeFinancingReportWorkerConfig,
  previousCalendarMonthWindow,
  previousMondaySundayWindow
} = require("../financing-trends/financing-report-schedule-service.js");

test("financing report schedule creates weekly job on Monday for previous Monday to Sunday", () => {
  const jobs = collectDueFinancingReportJobs({
    enabled: "1",
    weeklyEnabled: "1",
    weeklyRunDay: "1",
    weeklyRunAt: "09:00",
    monthlyEnabled: "0",
    semiannualEnabled: "0"
  }, { lastRuns: {} }, new Date("2026-07-06T09:05:00+08:00"));

  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].kind, "weekly");
  assert.equal(jobs[0].from, "2026-06-29");
  assert.equal(jobs[0].to, "2026-07-05");
  assert.equal(jobs[0].title, "投融资周报｜2026-07-05");
});

test("financing report schedule creates independent China overseas healthcare and AI monthly jobs", () => {
  const jobs = collectDueFinancingReportJobs({
    enabled: "1",
    weeklyEnabled: "0",
    monthlyEnabled: "1",
    monthlyRunDays: "1,16",
    monthlyRunAt: "09:30",
    monthlyLookbackDays: "31",
    semiannualEnabled: "0"
  }, { lastRuns: {} }, new Date("2026-07-01T09:31:00+08:00"));

  assert.equal(jobs.length, 4);
  assert.deepEqual(jobs.map((job) => job.variant), ["cn", "overseas", "healthcare", "ai"]);
  assert.deepEqual(jobs.map((job) => job.key), [
    "monthly:cn:2026-07-01",
    "monthly:overseas:2026-07-01",
    "monthly:healthcare:2026-07-01",
    "monthly:ai:2026-07-01"
  ]);
  assert.equal(jobs[0].from, "2026-06-01");
  assert.equal(jobs[0].to, "2026-06-30");
  assert.match(jobs[0].title, /中国投融资月度趋势观察/);
  assert.match(jobs[1].title, /海外投融资月度趋势观察/);
  assert.match(jobs[2].title, /医疗行业投融资月度趋势观察/);
  assert.match(jobs[3].title, /AI 行业投融资月度趋势观察/);
});

test("financing report schedule preserves a completed legacy China run and schedules new variants", () => {
  const jobs = collectDueFinancingReportJobs({
    enabled: "1",
    weeklyEnabled: "0",
    monthlyEnabled: "1",
    monthlyRunDays: "1",
    monthlyRunAt: "09:30",
    semiannualEnabled: "0"
  }, { lastRuns: { "monthly:2026-07-01": { status: "completed" } } }, new Date("2026-07-01T10:00:00+08:00"));

  assert.deepEqual(jobs.map((job) => job.variant), ["overseas", "healthcare", "ai"]);
});

test("financing report schedule creates semiannual annual-trend job", () => {
  const jobs = collectDueFinancingReportJobs({
    enabled: "1",
    weeklyEnabled: "0",
    monthlyEnabled: "0",
    semiannualEnabled: "1",
    semiannualRunMonths: "1,7",
    semiannualRunDay: "1",
    semiannualRunAt: "10:00",
    semiannualLookbackDays: "365"
  }, { lastRuns: {} }, new Date("2026-07-01T10:01:00+08:00"));

  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].kind, "semiannual");
  assert.equal(jobs[0].from, "2025-07-02");
  assert.equal(jobs[0].to, "2026-07-01");
});

test("financing report schedule skips jobs completed for same Monday run date", () => {
  const state = { lastRuns: { "weekly:2026-07-06": { status: "completed" } } };
  const jobs = collectDueFinancingReportJobs({
    enabled: "1",
    weeklyEnabled: "1",
    weeklyRunDay: "1",
    weeklyRunAt: "09:00",
    monthlyEnabled: "0",
    semiannualEnabled: "0"
  }, state, new Date("2026-07-06T12:00:00+08:00"));

  assert.deepEqual(jobs, []);
});

test("financing report schedule retries jobs failed for same date", () => {
  const state = { lastRuns: { "weekly:2026-07-06": { status: "failed" } } };
  const jobs = collectDueFinancingReportJobs({
    enabled: "1",
    weeklyEnabled: "1",
    weeklyRunDay: "1",
    weeklyRunAt: "09:00",
    monthlyEnabled: "0",
    semiannualEnabled: "0"
  }, state, new Date("2026-07-06T12:00:00+08:00"));

  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].kind, "weekly");
});

test("financing report schedule does not redispatch queued, running, or exhausted jobs", () => {
  const config = {
    enabled: "1",
    weeklyEnabled: "1",
    weeklyRunDay: "1",
    weeklyRunAt: "09:00",
    monthlyEnabled: "0",
    semiannualEnabled: "0"
  };
  const now = new Date("2026-07-06T12:00:00+08:00");

  for (const status of ["queued", "running", "cancelled", "retry_exhausted"]) {
    const state = { lastRuns: { "weekly:2026-07-06": { status } } };
    assert.deepEqual(collectDueFinancingReportJobs(config, state, now), [], status);
  }
});

test("financing report schedule normalizes config and windows", () => {
  const config = normalizeFinancingReportWorkerConfig({
    enabled: true,
    monthlyRunDays: "16,1,40",
    semiannualRunMonths: "7,1,13",
    weeklyRunAt: "9:05"
  });

  assert.equal(config.enabled, "1");
  assert.equal(config.weeklyRunDay, "1");
  assert.equal(config.monthlyRunDays, "1");
  assert.equal(config.semiannualRunMonths, "1,7");
  assert.equal(config.weeklyRunAt, "09:05");
  assert.deepEqual(dateWindow(new Date("2026-07-03T12:00:00+08:00"), 7), {
    from: "2026-06-27",
    to: "2026-07-03"
  });
  assert.deepEqual(previousMondaySundayWindow(new Date("2026-07-06T12:00:00+08:00")), {
    from: "2026-06-29",
    to: "2026-07-05"
  });
  assert.deepEqual(previousCalendarMonthWindow(new Date("2026-03-01T12:00:00+08:00")), {
    from: "2026-02-01",
    to: "2026-02-28"
  });
});

test("financing report schedule does not publish a second monthly report mid-month", () => {
  const jobs = collectDueFinancingReportJobs({
    enabled: "1",
    weeklyEnabled: "0",
    monthlyEnabled: "1",
    monthlyRunDays: "1,16",
    monthlyRunAt: "09:30",
    semiannualEnabled: "0"
  }, { lastRuns: {} }, new Date("2026-07-16T10:00:00+08:00"));

  assert.deepEqual(jobs, []);
});
