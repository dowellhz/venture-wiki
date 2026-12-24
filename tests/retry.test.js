const assert = require("node:assert/strict");
const test = require("node:test");
const { calculateRetryDelay, sleep, withRetry } = require("../shared/retry.js");

test("withRetry retries until the wrapped function succeeds", async () => {
  let attempts = 0;
  const retryEvents = [];
  const delays = [];
  const run = withRetry(async () => {
    attempts += 1;
    if (attempts < 3) throw new Error(`temporary-${attempts}`);
    return "ok";
  }, {
    maxAttempts: 3,
    baseDelayMs: 10,
    sleep: async (delayMs) => delays.push(delayMs),
    onRetry: async (event) => retryEvents.push({
      attempt: event.attempt,
      nextAttempt: event.nextAttempt,
      maxAttempts: event.maxAttempts,
      delayMs: event.delayMs,
      message: event.error.message
    })
  });

  assert.equal(await run(), "ok");
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [10, 20]);
  assert.deepEqual(retryEvents, [
    { attempt: 1, nextAttempt: 2, maxAttempts: 3, delayMs: 10, message: "temporary-1" },
    { attempt: 2, nextAttempt: 3, maxAttempts: 3, delayMs: 20, message: "temporary-2" }
  ]);
});

test("withRetry stops when shouldRetry rejects an error", async () => {
  let attempts = 0;
  const run = withRetry(async () => {
    attempts += 1;
    const error = new Error("bad request");
    error.code = "VALIDATION";
    throw error;
  }, {
    maxAttempts: 3,
    shouldRetry: (error) => error.code !== "VALIDATION",
    sleep: async () => {
      throw new Error("sleep should not run");
    }
  });

  await assert.rejects(run, /bad request/);
  assert.equal(attempts, 1);
});

test("calculateRetryDelay supports fixed, linear, exponential and max delay", () => {
  assert.equal(calculateRetryDelay({ attempt: 3, baseDelayMs: 100, backoff: "fixed" }), 100);
  assert.equal(calculateRetryDelay({ attempt: 3, baseDelayMs: 100, backoff: "linear" }), 300);
  assert.equal(calculateRetryDelay({ attempt: 3, baseDelayMs: 100, backoff: "exponential" }), 400);
  assert.equal(calculateRetryDelay({ attempt: 5, baseDelayMs: 1000, maxDelayMs: 3000 }), 3000);
});

test("sleep rejects when the abort signal is triggered", async () => {
  const controller = new AbortController();
  const pending = sleep(1000, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});
