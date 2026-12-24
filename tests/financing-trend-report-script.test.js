"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("monthly financing CLI keeps its store open until the report pipeline settles", async () => {
  const { runFinancingTrendReport } = await import("../scripts/financing-trend-report.mjs");
  const events = [];
  const store = {
    isEnabled: () => true,
    recordAuditEvent: async () => {},
    close: async () => events.push("closed")
  };

  const result = await runFinancingTrendReport({
    args: { variant: "ai" },
    rootDir: "/fixtures/monthly-financing-lifecycle-test",
    createStore: () => store,
    createRunner: ({ store: runnerStore }) => ({
      run: async () => {
        assert.equal(runnerStore, store);
        events.push("started");
        await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual(events, ["started"]);
        events.push("finished");
        return { ok: true };
      }
    })
  });

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(events, ["started", "finished", "closed"]);
});

test("monthly financing CLI closes its store after a report pipeline failure", async () => {
  const { runFinancingTrendReport } = await import("../scripts/financing-trend-report.mjs");
  let closed = false;
  const store = {
    isEnabled: () => true,
    recordAuditEvent: async () => {},
    close: async () => { closed = true; }
  };

  await assert.rejects(() => runFinancingTrendReport({
    args: { variant: "healthcare" },
    rootDir: "/fixtures/monthly-financing-lifecycle-test",
    createStore: () => store,
    createRunner: () => ({ run: async () => { throw new Error("pipeline failed"); } })
  }), /pipeline failed/u);
  assert.equal(closed, true);
});
