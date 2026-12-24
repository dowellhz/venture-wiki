"use strict";

const { parseJsonResponse } = require("./client-error.js");

const DEFAULT_POLL_REQUEST_TIMEOUT_MS = 60 * 1000;

function createOpenDeepResearchClientRuntime({
  fetchImpl,
  hasInitialBaseUrl,
  hasInitialAssistantId,
  hasInitialTimeoutMs,
  initialBaseUrl,
  initialAssistantId,
  initialTimeoutMs,
  pollRequestTimeoutMs,
  getConfiguredBaseUrl = () => "",
  getConfiguredAssistantId = () => "",
  getConfiguredTimeoutMs = () => 0,
  getConfiguredPollRequestTimeoutMs = () => 0
} = {}) {
  function currentBaseUrl() {
    return String(hasInitialBaseUrl ? initialBaseUrl : getConfiguredBaseUrl()).replace(/\/+$/, "");
  }

  function currentAssistant() {
    return String(hasInitialAssistantId ? initialAssistantId : getConfiguredAssistantId()).trim();
  }

  function currentTimeoutMs() {
    return Number(hasInitialTimeoutMs
      ? initialTimeoutMs
      : (getConfiguredTimeoutMs() || 40 * 60 * 1000));
  }

  function currentPollRequestTimeoutMs() {
    const configured = Number(
      pollRequestTimeoutMs
      || getConfiguredPollRequestTimeoutMs()
      || DEFAULT_POLL_REQUEST_TIMEOUT_MS
    );
    return Number.isFinite(configured) && configured > 0
      ? configured
      : DEFAULT_POLL_REQUEST_TIMEOUT_MS;
  }

  async function postJson(path, body, signal) {
    const response = await fetchImpl(`${currentBaseUrl()}${path}`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    });
    return parseJsonResponse(response);
  }

  async function getJson(path, signal) {
    const timeoutMs = currentPollRequestTimeoutMs();
    const requestSignal = createTimedRequestSignal(signal, timeoutMs);
    try {
      const response = await fetchImpl(`${currentBaseUrl()}${path}`, {
        method: "GET",
        signal: requestSignal.signal,
        headers: { "Content-Type": "application/json" }
      });
      return await parseJsonResponse(response);
    } catch (error) {
      if (!requestSignal.didTimeout() || signal?.aborted) throw error;
      throw createPollRequestTimeoutError(path, timeoutMs, error);
    } finally {
      requestSignal.clear();
    }
  }

  return { currentAssistant, currentBaseUrl, currentTimeoutMs, getJson, postJson };
}

function createTimedRequestSignal(parentSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromParent = () => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) abortFromParent();
  else parentSignal?.addEventListener?.("abort", abortFromParent, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  timer.unref?.();
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    clear() {
      clearTimeout(timer);
      parentSignal?.removeEventListener?.("abort", abortFromParent);
    }
  };
}

function createPollRequestTimeoutError(path, timeoutMs, cause) {
  const error = new Error(
    `Open Deep Research 状态读取超时（${Math.ceil(timeoutMs / 1000)} 秒）：${path}`,
    { cause }
  );
  error.name = "OpenDeepResearchRequestTimeoutError";
  error.code = "ETIMEDOUT";
  error.retryable = true;
  return error;
}

module.exports = {
  DEFAULT_POLL_REQUEST_TIMEOUT_MS,
  createOpenDeepResearchClientRuntime
};
