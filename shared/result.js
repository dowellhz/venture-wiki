"use strict";

class Result {
  static ok(value = {}) {
    const payload = isPlainObject(value) ? value : { value };
    return attachResultMethods({ ok: true, ...payload }, value);
  }

  static fail(error, payload = {}) {
    return attachResultMethods({
      ok: false,
      ...payload,
      error: normalizeResultError(error ?? payload.error)
    });
  }
}

function resultOk(payload = {}) {
  return Result.ok(payload);
}

function resultFail(error, payload = {}) {
  return Result.fail(error, payload);
}

function resultFromBoolean(condition, payload = {}, error = "") {
  return condition ? resultOk(payload) : resultFail(error || payload.error || "Operation failed", payload);
}

function normalizeResultError(error) {
  if (error instanceof Error) return error.message || String(error);
  return String(error || "Operation failed");
}

function resultFailureMetadata(error) {
  return {
    ...(typeof error?.code === "string" ? { code: error.code } : {}),
    ...(typeof error?.retryable === "boolean" ? { retryable: error.retryable } : {})
  };
}

function resultToError(result) {
  return Object.assign(new Error(normalizeResultError(result?.error)), resultFailureMetadata(result));
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function attachResultMethods(result, value = undefined) {
  Object.defineProperties(result, {
    isOk: { value: () => result.ok === true },
    isFail: { value: () => result.ok !== true },
    getValue: { value: () => {
      if (result.ok !== true) throw new Error("Cannot get value from failed Result");
      return value;
    } },
    getError: { value: () => result.ok === true ? "" : result.error },
    map: { value: (fn) => result.ok === true ? Result.ok(fn(value)) : result },
    orElse: { value: (fallback) => result.ok === true ? value : fallback }
  });
  return result;
}

module.exports = {
  Result,
  resultOk,
  resultFail,
  resultFromBoolean,
  normalizeResultError,
  resultFailureMetadata,
  resultToError
};
