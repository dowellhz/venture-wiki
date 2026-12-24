"use strict";

function createOpenDeepResearchHttpError(status, detail = "") {
  const normalizedStatus = Number(status || 0);
  const error = new Error(`HTTP ${normalizedStatus}${detail ? ` ${detail}` : ""}`);
  error.name = "OpenDeepResearchHttpError";
  error.code = "OPEN_DEEP_RESEARCH_HTTP_ERROR";
  error.status = normalizedStatus;
  return error;
}

function isMissingOpenDeepResearchState(error) {
  return Number(error?.status || 0) === 404;
}

module.exports = {
  createOpenDeepResearchHttpError,
  isMissingOpenDeepResearchState
};
