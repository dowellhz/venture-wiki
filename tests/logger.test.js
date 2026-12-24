const assert = require("node:assert/strict");
const test = require("node:test");

const { createLogger } = require("../shared/logger.js");

test("logger writes debug info warn and error with timestamp and name", () => {
  const calls = [];
  const logger = createLogger({
    name: "test",
    level: "debug",
    now: () => "2026-07-03T00:00:00.000Z",
    sink: {
      debug: (...args) => calls.push(["debug", args]),
      info: (...args) => calls.push(["info", args]),
      warn: (...args) => calls.push(["warn", args]),
      error: (...args) => calls.push(["error", args])
    }
  });

  logger.debug("debug message");
  logger.info("info message");
  logger.warn("warn message");
  logger.error("error message", new Error("boom"));

  assert.equal(calls.length, 4);
  assert.deepEqual(calls[0], ["debug", ["2026-07-03T00:00:00.000Z [test]", "debug message"]]);
  assert.deepEqual(calls[1], ["info", ["2026-07-03T00:00:00.000Z [test]", "info message"]]);
  assert.deepEqual(calls[2], ["warn", ["2026-07-03T00:00:00.000Z [test]", "warn message"]]);
  assert.equal(calls[3][0], "error");
  assert.equal(calls[3][1][0], "2026-07-03T00:00:00.000Z [test]");
  assert.equal(calls[3][1][1], "error message");
});

test("logger falls back to log when a level is missing", () => {
  const calls = [];
  const logger = createLogger({
    now: () => "2026-07-03T00:00:00.000Z",
    sink: { log: (...args) => calls.push(args) }
  });

  logger.warn("fallback");

  assert.deepEqual(calls, [["2026-07-03T00:00:00.000Z", "fallback"]]);
});

test("logger honors level filtering", () => {
  const calls = [];
  const logger = createLogger({
    level: "warn",
    now: () => "2026-07-03T00:00:00.000Z",
    sink: {
      info: (...args) => calls.push(["info", args]),
      warn: (...args) => calls.push(["warn", args])
    }
  });

  logger.info("hidden");
  logger.warn("visible");

  assert.deepEqual(calls, [["warn", ["2026-07-03T00:00:00.000Z", "visible"]]]);
});

test("logger child includes context metadata", () => {
  const calls = [];
  const logger = createLogger({
    now: () => "2026-07-03T00:00:00.000Z",
    sink: { info: (...args) => calls.push(args) }
  }).child({ requestId: "req_1" });

  logger.info("message");

  assert.deepEqual(calls, [["2026-07-03T00:00:00.000Z", "message", "{\"requestId\":\"req_1\"}"]]);
});
