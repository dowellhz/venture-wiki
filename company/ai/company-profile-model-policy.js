"use strict";

const { isOperationBudgetExceededError } = require("../../shared/operation-time-budget.js");

const CRITICAL_RECOVERY_FIELDS = new Set([
  "CEO",
  "创始团队",
  "本轮融资",
  "融资历史"
]);

const DEFAULT_FIELD_TIMEOUT_MS = 30 * 1000;
const DEFAULT_FIELD_GROUP_TIMEOUT_MS = 45 * 1000;
const FIRST_PASS_MAX_ATTEMPTS = 1;
const DEFAULT_MAX_CONSECUTIVE_TIMEOUTS = 3;

function resolveCompanyProfileRequestPolicy(operation, readRuntimeEnv = () => "") {
  const grouped = operation === "field_group";
  const configured = Number(readRuntimeEnv(
    grouped ? "DEEPSEEK_FIELD_GROUP_TIMEOUT_MS" : "DEEPSEEK_FIELD_TIMEOUT_MS"
  ));
  return {
    maxAttempts: FIRST_PASS_MAX_ATTEMPTS,
    timeoutMs: Number.isFinite(configured) && configured > 0
      ? configured
      : (grouped ? DEFAULT_FIELD_GROUP_TIMEOUT_MS : DEFAULT_FIELD_TIMEOUT_MS)
  };
}

function createCompanyProfileRecoveryPolicy({
  maxConsecutiveTimeouts = DEFAULT_MAX_CONSECUTIVE_TIMEOUTS
} = {}) {
  const threshold = Math.max(1, Number(maxConsecutiveTimeouts) || DEFAULT_MAX_CONSECUTIVE_TIMEOUTS);
  let consecutiveTimeouts = 0;
  let timeoutFailures = 0;
  let open = false;
  let budgetExceeded = false;

  function recordSuccess() {
    consecutiveTimeouts = 0;
  }

  function recordFailure(error) {
    if (isOperationBudgetExceededError(error)) {
      budgetExceeded = true;
      const opened = !open;
      open = true;
      return snapshot(opened);
    }
    if (!isModelTimeoutError(error)) {
      consecutiveTimeouts = 0;
      return snapshot(false);
    }
    consecutiveTimeouts += 1;
    timeoutFailures += 1;
    const opened = !open && consecutiveTimeouts >= threshold;
    if (opened) open = true;
    return snapshot(opened);
  }

  function selectGroupFallbackFields(fields, error, { targeted = false } = {}) {
    if (open) return [];
    const candidates = Array.isArray(fields) ? fields : [];
    if (!isModelTimeoutError(error)) return candidates;
    if (targeted) return candidates;
    return candidates.filter((field) => isCriticalRecoveryField(field));
  }

  function shouldRepairValidation({ field, validation, targeted = false } = {}) {
    return !open
      && validation?.action === "retry"
      && (targeted || isCriticalRecoveryField(field));
  }

  function snapshot(opened = false) {
    const status = budgetExceeded || open
      ? "incomplete"
      : (timeoutFailures > 0 ? "degraded" : "complete");
    return {
      consecutiveTimeouts,
      timeoutFailures,
      maxConsecutiveTimeouts: threshold,
      open,
      opened,
      budgetExceeded,
      status
    };
  }

  return {
    canAttempt: () => !open,
    recordFailure,
    recordSuccess,
    selectGroupFallbackFields,
    shouldRepairValidation,
    snapshot
  };
}

function isCriticalRecoveryField(field = {}) {
  return CRITICAL_RECOVERY_FIELDS.has(String(field.name || field).trim());
}

function isModelTimeoutError(error) {
  return error?.code === "MODEL_REQUEST_TIMEOUT"
    || /(?:hard\s+)?timeout|超时/i.test(String(error?.message || error || ""));
}

module.exports = {
  CRITICAL_RECOVERY_FIELDS,
  DEFAULT_FIELD_GROUP_TIMEOUT_MS,
  DEFAULT_FIELD_TIMEOUT_MS,
  DEFAULT_MAX_CONSECUTIVE_TIMEOUTS,
  FIRST_PASS_MAX_ATTEMPTS,
  createCompanyProfileRecoveryPolicy,
  isCriticalRecoveryField,
  isModelTimeoutError,
  resolveCompanyProfileRequestPolicy
};
