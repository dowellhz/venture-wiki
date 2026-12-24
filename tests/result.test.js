"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { Result, resultFail, resultFromBoolean, resultOk, normalizeResultError } = require("../shared/result.js");

test("Result.ok keeps plain object compatibility and exposes methods", () => {
  const value = { id: "entry_1", title: "星辰天合" };
  const result = Result.ok(value);

  assert.deepEqual(result, { ok: true, id: "entry_1", title: "星辰天合" });
  assert.equal(result.isOk(), true);
  assert.equal(result.isFail(), false);
  assert.equal(result.getValue(), value);
  assert.equal(result.map((entry) => entry.title).orElse(""), "星辰天合");
});

test("Result.fail normalizes errors and preserves payload fields", () => {
  const result = Result.fail(new Error("boom"), { state: { entries: [] } });

  assert.deepEqual(result, { ok: false, state: { entries: [] }, error: "boom" });
  assert.equal(result.isOk(), false);
  assert.equal(result.isFail(), true);
  assert.equal(result.getError(), "boom");
  assert.equal(result.orElse("fallback"), "fallback");
  assert.throws(() => result.getValue(), /Cannot get value/);
});

test("legacy result helpers delegate to Result", () => {
  assert.deepEqual(resultOk({ saved: true }), { ok: true, saved: true });
  assert.deepEqual(resultFail("failed", { skipped: true }), { ok: false, skipped: true, error: "failed" });
  assert.deepEqual(resultFromBoolean(false, {}, "nope"), { ok: false, error: "nope" });
});

test("Result covers scalar values, success fallbacks and failure mapping", () => {
  for (const value of [null, "text", 0, false, [1, 2]]) {
    const result = Result.ok(value);
    assert.equal(result.ok, true);
    assert.equal(result.value, value);
    assert.equal(result.getValue(), value);
    assert.equal(result.getError(), "");
    assert.equal(result.orElse("fallback"), value);
  }
  const failed = Result.fail("bad");
  assert.equal(failed.map(() => "unreachable"), failed);
  assert.deepEqual(resultFromBoolean(true, { saved: true }), { ok: true, saved: true });
  assert.equal(resultFromBoolean(false, { error: "payload error" }).error, "payload error");
  assert.equal(resultFromBoolean(false).error, "Operation failed");
});

test("Result error normalization covers empty errors and Error fallbacks", () => {
  assert.equal(normalizeResultError(""), "Operation failed");
  assert.equal(normalizeResultError(null), "Operation failed");
  assert.equal(normalizeResultError(new Error("boom")), "boom");
  assert.equal(normalizeResultError(new Error()), "Error");
  assert.equal(Result.fail(undefined, { error: "payload failure" }).error, "payload failure");
  assert.equal(Result.fail(undefined).error, "Operation failed");
});

test("explicit failure conversion preserves typed control metadata without copying arbitrary fields", () => {
  const { resultFailureMetadata, resultToError } = require("../shared/result.js");
  const original = Object.assign(new Error("denied"), { code: "MODEL_BUDGET_EXHAUSTED", retryable: false, secret: "private" });
  const result = Result.fail(original, resultFailureMetadata(original));
  assert.deepEqual(result, { ok: false, error: "denied", code: original.code, retryable: false });
  const error = resultToError(result);
  assert.equal(error.message, original.message);
  assert.equal(error.code, original.code);
  assert.equal(error.retryable, false);
  assert.equal(error.secret, undefined);
  assert.deepEqual(resultFailureMetadata({ code: 1, retryable: "false" }), {});
  assert.equal(resultToError(Result.fail("plain failure")).message, "plain failure");
});
