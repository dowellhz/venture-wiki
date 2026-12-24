"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { PassThrough, Readable } = require("node:stream");
const { readBodyJson, jsonBodyPolicy } = require("../shared/http-json-body-reader.js");

test("JSON reader reserves shared capacity before buffering and returns it after failure", async () => {
  const { createBodyReadBudget } = require("../shared/http-json-body-reader.js");
  const bodyBudget = createBodyReadBudget({ maxBytes: 20, maxReaders: 1 });
  const first = new PassThrough();
  const pending = readBodyJson(first, { maxBytes: 10, bodyBudget });
  const denied = new PassThrough();
  await assert.rejects(readBodyJson(denied, { maxBytes: 10, bodyBudget }), { statusCode: 503 });
  assert.equal(denied.listenerCount("data"), 0);
  first.end("invalid");
  await assert.rejects(pending, { statusCode: 400 });
  assert.equal(bodyBudget.snapshot().reservedBytes, 0);
  assert.deepEqual(await readBodyJson(Readable.from([Buffer.from("{}")]), { maxBytes: 10, bodyBudget }), {});
  assert.equal(bodyBudget.snapshot().readers, 0);
  const release = bodyBudget.acquire(20);
  assert.equal(bodyBudget.acquire(1), null);
  release();
  release();
  assert.equal(bodyBudget.snapshot().reservedBytes, 0);
  denied.destroy();
});

test("JSON body limits count UTF8 bytes across chunks without Content-Length", async () => {
  const req = Readable.from([Buffer.from('{"a":"'), Buffer.from("中文"), Buffer.from('"}')]);
  await assert.rejects(readBodyJson(req, { maxBytes: 10 }), { statusCode: 413 });
  assert.equal(req.listenerCount("data"), 0);
  assert.equal(req.isPaused(), true);
});

test("JSON declared oversize and malformed lengths fail before reading", async () => {
  for (const [value, statusCode] of [["999", 413], ["-1", 400]]) {
    const req = new PassThrough();
    req.headers = { "content-length": value };
    await assert.rejects(readBodyJson(req, { maxBytes: 10 }), { statusCode });
    assert.equal(req.listenerCount("data"), 0);
    req.destroy();
  }
});

test("JSON reader deadline releases buffers and stream listeners", async () => {
  const req = new PassThrough();
  let expire;
  let cancelled = false;
  const pending = readBodyJson(req, {
    scheduleTimeout: (callback) => { expire = callback; return "deadline"; },
    cancelTimeout: (timer) => { assert.equal(timer, "deadline"); cancelled = true; }
  });
  req.write('{"partial":');
  expire();
  await assert.rejects(pending, { statusCode: 408 });
  assert.equal(cancelled, true);
  assert.equal(req.listenerCount("data"), 0);
  req.destroy();
});

test("JSON reader reports disconnects and consumes the subsequent reset error", async () => {
  const req = new PassThrough();
  const pending = readBodyJson(req);
  req.write('{"partial":');
  req.emit("aborted");
  req.emit("error", new Error("connection reset"));
  await assert.rejects(pending, { statusCode: 400 });
  req.destroy();
});

test("JSON upload policy keeps base64 routes separate from telemetry and ordinary JSON", async () => {
  const ordinary = jsonBodyPolicy({ url: "/api/company-research" });
  const upload = jsonBodyPolicy({ url: "/api/uploads/stage?name=a" });
  const telemetry = jsonBodyPolicy({ url: "/api/client-log" });
  assert.equal(upload.maxBytes, 128 * 1024 * 1024);
  for (const url of ["/api/industry-papers", "/api/industry-prospectuses", "/api/legal/collections/example/files"]) {
    assert.equal(jsonBodyPolicy({ url }).maxBytes, upload.maxBytes);
  }
  assert.ok(upload.maxBytes > ordinary.maxBytes);
  assert.ok(telemetry.maxBytes < ordinary.maxBytes);
  assert.deepEqual(await readBodyJson(Readable.from([Buffer.from('{"a":1}')])), { a: 1 });
  await assert.rejects(readBodyJson(Readable.from([Buffer.from("private invalid text")])), {
    statusCode: 400, message: "Invalid JSON body"
  });
});
