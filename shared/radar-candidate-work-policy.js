"use strict";

const { MANUAL_EVIDENCE_WORK_PURPOSE } = require("./radar-candidate-source-checkpoint.js");

const EXPIRED_DRAFT_WORK_PURPOSE = "archive_expired_draft_candidate";

const FAILED_CANDIDATE_WORK_PURPOSES = Object.freeze(["correct_name", "review_retained_draft", MANUAL_EVIDENCE_WORK_PURPOSE, EXPIRED_DRAFT_WORK_PURPOSE]);

function canWorkOnFailedCandidate(purpose) {
  return FAILED_CANDIDATE_WORK_PURPOSES.includes(purpose);
}

module.exports = { EXPIRED_DRAFT_WORK_PURPOSE, FAILED_CANDIDATE_WORK_PURPOSES, canWorkOnFailedCandidate };
