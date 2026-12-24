"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter, getEventListeners } = require("node:events");
const { createPdfOcrWorkerFactory } = require("../ingest/material/pdf-ocr-worker-process.js");
function fixture() {
  const child = new EventEmitter(); const sent = []; const kills = [];
  child.send = (message, callback) => { sent.push(message); callback(); };
  child.kill = signal => { kills.push(signal); return true; };
  const create = createPdfOcrWorkerFactory({ forkProcess: (_file, _args, options) => {
    assert.equal(options.serialization, "advanced"); return child;
  } });
  return { child, sent, kills, create };
}

test("OCR initialization cancellation waits for process close and removes its listener", async () => {
  const { child, kills, create } = fixture(); const controller = new AbortController();
  const result = create("/languages", { signal: controller.signal });
  let settled = false;
  const rejected = assert.rejects(result, { name: "AbortError" }).then(() => { settled = true; });
  controller.abort(); await Promise.resolve();
  assert.deepEqual(kills, ["SIGKILL"]); assert.equal(settled, false);
  child.emit("message", { type: "ready" });
  child.emit("close", null, "SIGKILL"); await rejected;
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("OCR process correlates results, refuses concurrent requests and closes once", async () => {
  const { child, sent, kills, create } = fixture();
  const initializing = create("/languages"); child.emit("message", { type: "ready" });
  const worker = await initializing;
  const result = worker.recognize(Buffer.from("image"));
  await assert.rejects(worker.recognize(Buffer.alloc(0)), /已有识别请求/);
  child.emit("message", { type: "result", id: sent[1].id, text: "retained body" });
  assert.deepEqual(await result, { data: { text: "retained body" } });
  const done = worker.terminate(); assert.equal(worker.terminate(), done);
  assert.deepEqual(kills, ["SIGKILL"]); child.emit("close", null, "SIGKILL"); await done;
  await assert.rejects(worker.recognize(Buffer.alloc(0)), /已终止/);
});

test("OCR process failure during recognition rejects only after close", async () => {
  const { child, create } = fixture(); const initializing = create("/languages");
  child.emit("message", { type: "ready" }); const worker = await initializing;
  const result = worker.recognize(Buffer.from("image"));
  const rejected = assert.rejects(result, /broken engine/);
  child.emit("message", { type: "error", error: "broken engine" });
  child.emit("close", null, "SIGKILL"); await rejected;
});

test("OCR process rejects a spawn error and does not spawn when already cancelled", async () => {
  const { child, create } = fixture();
  const rejected = assert.rejects(create("/languages"), /spawn denied/);
  child.emit("error", new Error("spawn denied")); child.emit("close", -1); await rejected;
  const controller = new AbortController(); controller.abort();
  const cancelled = createPdfOcrWorkerFactory({ forkProcess: () => assert.fail("must not spawn") });
  assert.throws(() => cancelled("/languages", { signal: controller.signal }), { name: "AbortError" });
});
