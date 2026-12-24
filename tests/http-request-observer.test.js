const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { observeHttpRequest } = require("../server/http-request-observer.js");

test("HTTP request observer records status, duration, bytes and a safe path", () => {
  const calls = [];
  const res = createResponse();
  const times = [100, 145];
  const observed = observeHttpRequest({
    req: {
      method: "POST",
      url: "/api/search?token=secret",
      headers: { "x-request-id": "request_123" }
    },
    res,
    logger: { info: (...args) => calls.push(args) },
    now: () => times.shift()
  });

  res.statusCode = 201;
  res.write("hello");
  res.end(Buffer.from(" world"));
  res.emit("finish");
  res.emit("close");

  assert.equal(observed.requestId, "request_123");
  assert.equal(res.headers["X-Request-Id"], "request_123");
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0][1]), {
    requestId: "request_123",
    method: "POST",
    pathname: "/api/search",
    statusCode: 201,
    durationMs: 45,
    responseBytes: 11,
    outcome: "finish"
  });
});

test("HTTP request observer replaces unsafe request ids", () => {
  const res = createResponse();
  const observed = observeHttpRequest({
    req: { method: "GET", url: "/", headers: { "x-request-id": "bad\nvalue" } },
    res,
    logger: { info() {} },
    createRequestId: () => "generated-id"
  });
  assert.equal(observed.requestId, "generated-id");
});

function createResponse() {
  const res = new EventEmitter();
  res.headers = {};
  res.statusCode = 200;
  res.setHeader = (name, value) => {
    res.headers[name] = value;
  };
  res.write = () => true;
  res.end = () => undefined;
  return res;
}
