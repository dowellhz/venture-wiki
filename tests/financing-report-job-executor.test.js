"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");

const {
  createFinancingReportJobExecutor
} = require("../scripts/financing-report-job-executor.js");

test("financing report executor runs a monthly variant through the production CLI", async () => {
  const calls = [];
  const executor = createExecutor({ spawn: successfulSpawn(calls) });

  const result = await executor.execute({
    key: "monthly:ai:2026-10-01",
    kind: "monthly",
    variant: "ai",
    title: "AI 月报",
    from: "2026-09-01",
    to: "2026-10-01"
  });

  assert.equal(result.variant, "ai");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args[0], "scripts/financing-trend-report.mjs");
  assert.equal(calls[0].args.includes("--variant=ai"), true);
  assert.equal(calls[0].args.includes("--publish"), true);
});

test("financing report executor terminates a child when its schedule lease is cancelled", async () => {
  let killedWith = "";
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = (signal) => {
      killedWith = signal;
      queueMicrotask(() => child.emit("exit", null));
    };
    return child;
  };
  const executor = createExecutor({ spawn });
  const controller = new AbortController();
  const execution = executor.execute({
    key: "monthly:ai:2026-10-01",
    kind: "monthly",
    variant: "ai",
    title: "AI 月报",
    from: "2026-09-01",
    to: "2026-10-01"
  }, { signal: controller.signal });

  controller.abort(new Error("lease lost"));

  await assert.rejects(execution, /lease lost/);
  assert.equal(killedWith, "SIGTERM");
});

test("target financing report executor runs monthly and semiannual reports in process", async () => {
  const calls = [];
  const spawn = () => { throw new Error("child process must not start"); };
  const executor = createFinancingReportJobExecutor({
    rootDir: "/repo",
    getRuntimeEnvValue: () => "1",
    getRuntimeEnvObject: () => ({}),
    logger: { info() {}, error() {} },
    spawn,
    runTrendReport: async (args, options) => {
      calls.push({ args, options });
      return { ok: true, variant: args.variant };
    }
  });
  const controller = new AbortController();

  const monthly = await executor.execute({
    key: "monthly:ai:2026-10-01",
    kind: "monthly",
    variant: "ai",
    title: "AI 月报",
    from: "2026-09-01",
    to: "2026-10-01"
  }, { signal: controller.signal });
  const semiannual = await executor.execute({
    key: "semiannual:2026-07-01",
    kind: "semiannual",
    title: "中国投融资半年报",
    from: "2025-07-02",
    to: "2026-07-01"
  }, { signal: controller.signal });

  assert.equal(monthly.variant, "ai");
  assert.equal(semiannual.variant, "cn");
  assert.deepEqual(calls.map(({ args }) => args.variant), ["ai", "cn"]);
  assert.equal(calls.every(({ args }) => args.runResearch && args.publish), true);
  assert.equal(calls.every(({ options }) => options.signal === controller.signal), true);
});

test("target financing report executor runs weekly reports in process", async () => {
  const calls = [];
  const executor = createFinancingReportJobExecutor({
    rootDir: "/repo",
    getRuntimeEnvValue: () => "1",
    getRuntimeEnvObject: () => ({}),
    spawn: () => assert.fail("child process must not start"),
    runWeeklyScheduledReport: async (job, context) => {
      calls.push({ job, context });
      return { variants: ["cn"] };
    }
  });
  const context = { signal: new AbortController().signal, checkpoint() {} };
  const result = await executor.execute({ ...scheduleFixture(), kind: "weekly" }, context);

  assert.deepEqual(result.variants, ["cn"]);
  assert.equal(calls[0].context, context);
});

function createExecutor({ spawn }) {
  return createFinancingReportJobExecutor({
    rootDir: "/repo",
    getRuntimeEnvValue: () => "1",
    getRuntimeEnvObject: () => ({}),
    logger: { info() {}, error() {} },
    spawn
  });
}

function successfulSpawn(calls) {
  return (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    queueMicrotask(() => child.emit("exit", 0));
    return child;
  };
}

function scheduleFixture() {
  return {
    key: "weekly:2026-10-02",
    title: "融资周报",
    from: "2026-09-26",
    to: "2026-10-02"
  };
}
