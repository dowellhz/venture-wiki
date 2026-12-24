"use strict";

const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

function resetStuckFinancingCandidate(candidate = {}, options = {}) {
  return {
    ...candidate,
    autoIngestStatus: "",
    autoIngestDisposition: "",
    autoIngestFailureCategory: "",
    autoIngestJobId: "",
    autoIngestNextRetryAt: "",
    autoIngestError: "后台任务状态遗留已清理，候选已退回自动入库队列。",
    ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.REOPEN, {
      updatedAt: options.updatedAt
    })
  };
}

module.exports = { resetStuckFinancingCandidate };
