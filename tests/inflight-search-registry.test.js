"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createInflightSearchRegistry } = require("../browser-search/inflight-search-registry.js");

test("inflight registry coalesces work while preserving subscriber cancellation", async () => {
  let calls = 0;
  let finish;
  let sharedSignal;
  const registry = createInflightSearchRegistry();
  const operation = (signal) => {
    calls += 1;
    sharedSignal = signal;
    return new Promise((resolve) => { finish = resolve; });
  };
  const controller = new AbortController();
  const first = registry.run("same", operation, { signal: controller.signal });
  const second = registry.run("same", operation);
  controller.abort();
  await assert.rejects(first, (error) => error.name === "AbortError");
  assert.equal(sharedSignal.aborted, false);
  finish("done");
  assert.equal(await second, "done");
  assert.equal(calls, 1);
  assert.equal(registry.status().coalescedRequests, 1);
});

test("inflight registry aborts shared work after every subscriber leaves", async () => {
  let sharedSignal;
  const registry = createInflightSearchRegistry();
  const operation = (signal) => new Promise((_resolve, reject) => {
    sharedSignal = signal;
    signal.addEventListener("abort", () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      reject(error);
    }, { once: true });
  });
  const left = new AbortController();
  const right = new AbortController();
  const first = registry.run("same", operation, { signal: left.signal });
  const second = registry.run("same", operation, { signal: right.signal });
  await Promise.resolve();
  left.abort();
  right.abort();
  await Promise.allSettled([first, second]);
  assert.equal(sharedSignal.aborted, true);
});
