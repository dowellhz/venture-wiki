"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createSearchEngineExecutionPolicy } = require("../browser-search/search-engine-execution-policy.js");

test("engine execution policy bounds concurrency and spaces request starts", async () => {
  let now = 0;
  let timer;
  const starts = [];
  const finishes = [];
  const policy = createSearchEngineExecutionPolicy({
    engine: "bing",
    maxConcurrency: 1,
    minimumIntervalMs: 50,
    now: () => now,
    schedule: (run, delay) => { timer = { run, delay }; return 1; }
  });
  const operation = () => new Promise((resolve) => { starts.push(now); finishes.push(resolve); });
  const first = policy.execute(operation);
  const second = policy.execute(operation);
  await Promise.resolve();
  assert.deepEqual(starts, [0]);
  assert.equal(policy.status().queuedRequests, 1);
  finishes.shift()("first");
  await first;
  assert.equal(timer.delay, 50);
  now = 50;
  timer.run();
  await Promise.resolve();
  assert.deepEqual(starts, [0, 50]);
  finishes.shift()("second");
  assert.equal(await second, "second");
});

test("engine execution policy rejects overflow without affecting active work", async () => {
  let finish;
  const policy = createSearchEngineExecutionPolicy({ engine: "brave", maxConcurrency: 1, maxQueuedRequests: 1 });
  const first = policy.execute(() => new Promise((resolve) => { finish = resolve; }));
  const second = policy.execute(async () => "second");
  await assert.rejects(policy.execute(async () => "third"), (error) => error.code === "queue_full" && error.engine === "brave");
  assert.equal(policy.status().rejectedRequests, 1);
  finish("first");
  assert.equal(await first, "first");
  assert.equal(await second, "second");
});

test("engine execution policy removes an aborted queued request", async () => {
  let finish;
  const policy = createSearchEngineExecutionPolicy({ engine: "startpage", maxConcurrency: 1 });
  const first = policy.execute(() => new Promise((resolve) => { finish = resolve; }));
  const controller = new AbortController();
  const queued = policy.execute(async () => "queued", { signal: controller.signal });
  controller.abort();
  await assert.rejects(queued, (error) => error.name === "AbortError");
  assert.equal(policy.status().queuedRequests, 0);
  finish();
  await first;
});
