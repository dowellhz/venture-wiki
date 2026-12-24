"use strict";

const { sanitizeErrorMessage } = require("./error-utils.js");
const { createOpenDeepResearchHttpError } = require("./http-error.js");
const { inspectOpenDeepResearchTransportError } = require("./transport-error-policy.js");

async function parseJsonResponse(response) {
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw createOpenDeepResearchHttpError(
      response.status,
      detail ? sanitizeErrorMessage(detail) : ""
    );
  }
  if (typeof response.arrayBuffer !== "function") return response.json();
  const bytes = await response.arrayBuffer();
  let text = "";
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (cause) {
    const error = new Error("Open Deep Research 返回了无效 UTF-8 响应");
    error.code = "OPEN_DEEP_RESEARCH_INVALID_UTF8";
    error.cause = cause;
    throw error;
  }
  return JSON.parse(text);
}

function createRecoveryExhaustedError(decision) {
  const error = new Error(decision.error || "Open Deep Research checkpoint 自动恢复次数已达上限");
  error.code = decision.code;
  error.recoveryCount = decision.recoveryCount;
  error.recoveryLimit = decision.recoveryLimit;
  return error;
}

function createOpenDeepResearchTimeoutError(timeoutMs) {
  const minutes = Math.max(1, Math.round(Number(timeoutMs || 0) / 60000));
  const error = new Error(
    `Open Deep Research 研究超过 ${minutes} 分钟未完成，已停止；原始材料与 checkpoint 已保留，可直接重试`
  );
  error.name = "OpenDeepResearchTimeoutError";
  error.code = "OPEN_DEEP_RESEARCH_TIMEOUT";
  error.retryable = true;
  error.timeoutMs = Number(timeoutMs || 0);
  return error;
}

function wrapOpenDeepResearchError(error) {
  const transport = inspectOpenDeepResearchTransportError(error);
  const wrapped = new Error(
    `Open Deep Research 调用失败：${sanitizeErrorMessage(error?.message || String(error))}`
  );
  wrapped.code = error?.code || "OPEN_DEEP_RESEARCH_FAILED";
  if (Number.isFinite(Number(error?.status))) wrapped.status = Number(error.status);
  if (Number.isFinite(Number(error?.recoveryCount))) {
    wrapped.recoveryCount = Number(error.recoveryCount);
  }
  if (Number.isFinite(Number(error?.recoveryLimit))) {
    wrapped.recoveryLimit = Number(error.recoveryLimit);
  }
  wrapped.cause = error;
  wrapped.retryable = transport.retryable;
  wrapped.openDeepResearchTransportRetryExhausted = Boolean(
    error?.openDeepResearchTransportRetryExhausted
  );
  if (transport.retryable) wrapped.transport = transport;
  return wrapped;
}

module.exports = {
  createOpenDeepResearchTimeoutError,
  createRecoveryExhaustedError,
  parseJsonResponse,
  wrapOpenDeepResearchError
};
