"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createChildProcessExecutor } = require("../shared/child-process-executor.js");

test("child execution keeps cancellation pending until the process closes", async () => {
  const child = new EventEmitter(); let callback; let settled = false;
  const execute = createChildProcessExecutor({ execFileImpl: (_file, _args, _options, done) => { callback = done; return child; } });
  const result = execute("python", [], {}).finally(() => { settled = true; });
  const rejected = assert.rejects(result, { name: "AbortError" });
  callback(Object.assign(new Error("cancelled"), { name: "AbortError" }), "", "");
  await Promise.resolve(); assert.equal(settled, false);
  child.emit("close", null, "SIGKILL"); await rejected;
});

test("child execution handles close before callback, output and synchronous spawn errors", async () => {
  const child = new EventEmitter(); let callback;
  const execute = createChildProcessExecutor({ execFileImpl: (_file, _args, _options, done) => { callback = done; return child; } });
  const result = execute("python", [], {}); child.emit("close", 0); callback(null, "body", "warning");
  assert.deepEqual(await result, { stdout: "body", stderr: "warning" });
  await assert.rejects(createChildProcessExecutor({ execFileImpl: () => { throw new Error("spawn failed"); } })("python", [], {}), /spawn failed/);
});

test("child executor owns cancellation so SIGKILL is honored and pre-cancelled work never spawns", async () => {
  const controller = new AbortController(); const child = new EventEmitter(); let callback; let killSignal;
  child.kill = signal => { killSignal = signal; return true; };
  const execute = createChildProcessExecutor({ execFileImpl: (_file, _args, options, done) => {
    assert.equal(options.signal, undefined); callback = done; return child;
  } });
  const result = execute("python", [], { signal: controller.signal, killSignal: "SIGKILL" });
  const rejected = assert.rejects(result, { name: "AbortError" });
  controller.abort(); assert.equal(killSignal, "SIGKILL");
  callback(new Error("killed"), "", ""); child.emit("close", null, killSignal); await rejected;
  await assert.rejects(createChildProcessExecutor({ execFileImpl: () => assert.fail("must not spawn") })("python", [], { signal: controller.signal }), { name: "AbortError" });
});
