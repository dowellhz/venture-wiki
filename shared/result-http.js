"use strict";

const RESULT_HTTP_STATUS_BY_CODE = Object.freeze({
  invalid_argument: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  dependency_unavailable: 503,
  exhausted: 429,
  unavailable: 503,
  timeout: 504
});

function resolveResultHttpStatus(result = {}, successStatus = 200, failureStatus = 500) {
  if (result?.ok !== false) return normalizeStatus(successStatus, 200);
  return normalizeStatus(
    result.status || result.statusCode || RESULT_HTTP_STATUS_BY_CODE[result.code],
    failureStatus
  );
}

async function writeJsonResult({ json, res, result, successStatus = 200, failureStatus = 500 }) {
  return json(res, result, resolveResultHttpStatus(result, successStatus, failureStatus));
}

function normalizeStatus(value, fallback) {
  const status = Number(value);
  return Number.isInteger(status) && status >= 100 && status <= 599 ? status : fallback;
}

module.exports = { RESULT_HTTP_STATUS_BY_CODE, resolveResultHttpStatus, writeJsonResult };
