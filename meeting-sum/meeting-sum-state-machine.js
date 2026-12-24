"use strict";

const TRANSITIONS = Object.freeze({
  processing: Object.freeze({
    generate: "generated",
    request_review: "needs_review",
    retry_later: "failed_retriable"
  }),
  generated: Object.freeze({
    publish: "published",
    request_review: "needs_review",
    retry_later: "failed_retriable"
  }),
  needs_review: Object.freeze({
    retry: "processing",
    publish: "published"
  }),
  failed_retriable: Object.freeze({
    retry: "processing",
    request_review: "needs_review"
  }),
  published: Object.freeze({
    regenerate: "processing"
  })
});

function transitionMeetingSumReport(report = {}, event = "") {
  const current = String(report.status || "processing");
  const next = TRANSITIONS[current]?.[event];
  if (!next) throw new Error(`meeting-sum transition not allowed: ${current} -> ${event}`);
  return { ...report, status: next };
}

function canTransitionMeetingSumReport(status = "", event = "") {
  return Boolean(TRANSITIONS[String(status || "processing")]?.[event]);
}

module.exports = {
  TRANSITIONS,
  canTransitionMeetingSumReport,
  transitionMeetingSumReport
};
