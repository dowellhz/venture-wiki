"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  inspectOpenDeepResearchTransportError,
  isRetryableOpenDeepResearchTransportError
} = require("../ai/open-deep-research/transport-error-policy.js");

test("ODR transport policy recognizes transient network causes and retryable HTTP responses", () => {
  const fetchError = new TypeError("fetch failed", {
    cause: Object.assign(new Error("socket closed"), { code: "UND_ERR_SOCKET" })
  });
  const httpError = Object.assign(new Error("HTTP 503"), { status: 503 });

  assert.equal(isRetryableOpenDeepResearchTransportError(fetchError), true);
  assert.equal(isRetryableOpenDeepResearchTransportError(httpError), true);
  assert.equal(inspectOpenDeepResearchTransportError(fetchError).causeCode, "UND_ERR_SOCKET");
});

test("ODR transport policy does not retry aborts, authorization failures, or missing checkpoints", () => {
  const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
  assert.equal(isRetryableOpenDeepResearchTransportError(abort), false);
  assert.equal(isRetryableOpenDeepResearchTransportError(Object.assign(new Error("HTTP 401"), { status: 401 })), false);
  assert.equal(isRetryableOpenDeepResearchTransportError(Object.assign(new Error("HTTP 404"), { status: 404 })), false);
});

test("ODR transport policy retries a bounded request timeout with an abort cause", () => {
  const abortCause = Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
  const timeout = Object.assign(new Error("ODR state request timed out", { cause: abortCause }), {
    code: "ETIMEDOUT"
  });

  assert.equal(isRetryableOpenDeepResearchTransportError(timeout), true);
  assert.equal(inspectOpenDeepResearchTransportError(timeout).code, "ETIMEDOUT");
});
