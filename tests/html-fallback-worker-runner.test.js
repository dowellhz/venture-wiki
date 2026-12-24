"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { runHtmlFallbackExtraction } = require("../crawler/html-fallback-worker-runner.js");
function fixture() {
  const worker = new EventEmitter();
  let terminated = 0;
  worker.terminate = () => { terminated += 1; };
  return { worker, createWorker: () => worker, terminated: () => terminated };
}
test("HTML extraction releases its subprocess after receiving the result", async () => {
  const f = fixture();
  const promise = runHtmlFallbackExtraction({}, { createWorker: f.createWorker });
  f.worker.emit("message", { ok: true, candidates: [{ text: "article" }] });
  assert.deepEqual(await promise, [{ text: "article" }]);
  assert.equal(f.terminated(), 1);
});
test("HTML child native failure rejects extraction without affecting the host", async () => {
  const f = fixture();
  const promise = runHtmlFallbackExtraction({}, { createWorker: f.createWorker });
  f.worker.emit("exit", 134);
  await assert.rejects(promise, /exited 134/);
  assert.equal(f.terminated(), 1);
});
test("aborted HTML extraction stops its subprocess and settles only once", async () => {
  const f = fixture();
  const controller = new AbortController();
  const promise = runHtmlFallbackExtraction({}, { createWorker: f.createWorker, signal: controller.signal });
  controller.abort();
  f.worker.emit("exit", null);
  await assert.rejects(promise, { name: "AbortError" });
  assert.equal(f.terminated(), 1);
});
