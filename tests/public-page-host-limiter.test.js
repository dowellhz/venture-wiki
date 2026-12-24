"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPublicPageHostLimiter } = require("../crawler/public-page-host-limiter.js");

test("public page host limiter queues the same host until a slot is released", async () => {
  const limiter = createPublicPageHostLimiter({
    maxConcurrentPerHost: 1,
    minStartIntervalMs: 0,
    acquireTimeoutMs: 1000
  });

  const first = await limiter.acquire("https://example.com/a");
  let secondSettled = false;
  const secondPromise = limiter.acquire("https://example.com/b").then((value) => {
    secondSettled = true;
    return value;
  });
  await nextTurn();

  assert.equal(first.ok, true);
  assert.equal(secondSettled, false);
  assert.deepEqual(limiter.getStatus("https://example.com").getValue(), {
    hostname: "example.com",
    activeCount: 1,
    queueDepth: 1
  });

  first.release();
  const second = await secondPromise;
  assert.equal(second.ok, true);
  assert.equal(second.queued, true);
  assert.equal(second.queueDepthAtEnqueue, 1);
  second.release();
});

test("public page host limiter does not couple different hosts", async () => {
  const limiter = createPublicPageHostLimiter({
    maxConcurrentPerHost: 1,
    minStartIntervalMs: 0
  });

  const [first, second] = await Promise.all([
    limiter.acquire("https://a.example.com/a"),
    limiter.acquire("https://b.example.com/b")
  ]);

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  first.release();
  second.release();
});

test("public page host limiter spaces starts for the same host", async () => {
  let currentTime = 1000;
  const timers = [];
  const limiter = createPublicPageHostLimiter({
    maxConcurrentPerHost: 2,
    minStartIntervalMs: 100,
    acquireTimeoutMs: 1000,
    now: () => currentTime,
    setTimer: (callback, delayMs) => {
      const timer = { callback, delayMs, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => {
      timer.cleared = true;
    }
  });

  const first = await limiter.acquire("https://example.com/a");
  const secondPromise = limiter.acquire("https://example.com/b");
  const startTimer = timers.find((timer) => timer.delayMs === 100 && !timer.cleared);

  assert.equal(first.ok, true);
  assert.ok(startTimer);
  currentTime += 100;
  startTimer.callback();
  const second = await secondPromise;
  assert.equal(second.ok, true);
  assert.equal(second.waitedMs, 100);
  first.release();
  second.release();
});

test("public page host limiter removes an aborted waiter without consuming a slot", async () => {
  const limiter = createPublicPageHostLimiter({
    maxConcurrentPerHost: 1,
    minStartIntervalMs: 0,
    acquireTimeoutMs: 1000
  });
  const first = await limiter.acquire("https://example.com/a");
  const controller = new AbortController();
  const waiting = limiter.acquire("https://example.com/b", {
    signal: controller.signal
  });

  controller.abort();
  const aborted = await waiting;
  assert.equal(aborted.ok, false);
  assert.equal(aborted.code, "PUBLIC_FETCH_HOST_LIMIT_ABORTED");
  assert.equal(aborted.aborted, true);
  assert.equal(limiter.getStatus("https://example.com").queueDepth, 0);

  first.release();
  const next = await limiter.acquire("https://example.com/c");
  assert.equal(next.ok, true);
  next.release();
});

test("public page host limiter times out queued work with a Result failure", async () => {
  const limiter = createPublicPageHostLimiter({
    maxConcurrentPerHost: 1,
    minStartIntervalMs: 0,
    acquireTimeoutMs: 20
  });
  const first = await limiter.acquire("https://example.com/a");
  const timedOut = await limiter.acquire("https://example.com/b");

  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.code, "PUBLIC_FETCH_HOST_LIMIT_TIMEOUT");
  assert.equal(timedOut.hostThrottled, true);
  first.release();
});

test("public page host limiter rejects overflow without disturbing existing waiters", async () => {
  const limiter = createPublicPageHostLimiter({
    maxConcurrentPerHost: 1,
    minStartIntervalMs: 0,
    acquireTimeoutMs: 1000,
    maxQueuedPerHost: 1
  });
  const first = await limiter.acquire("https://example.com/a");
  const waiting = limiter.acquire("https://example.com/b");
  const overflow = await limiter.acquire("https://example.com/c");

  assert.equal(overflow.ok, false);
  assert.equal(overflow.code, "PUBLIC_FETCH_HOST_QUEUE_FULL");
  assert.equal(overflow.queueDepth, 1);
  first.release();
  const second = await waiting;
  assert.equal(second.ok, true);
  second.release();
});

function nextTurn() {
  return new Promise((resolve) => setImmediate(resolve));
}
