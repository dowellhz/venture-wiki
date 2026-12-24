"use strict";

const {
  createPipelineStageCheckpointService
} = require("../shared/pipeline-stage-checkpoint-service.js");
const {
  MEETING_SUM_PIPELINE_DEFINITION
} = require("./meeting-sum-pipeline-definition.js");

const MEETING_SUM_STAGES = MEETING_SUM_PIPELINE_DEFINITION.checkpointStages;

function createMeetingSumCheckpointService(context = {}) {
  const identity = context.checkpointIdentity || {};
  return createPipelineStageCheckpointService({
    context,
    namespace: "meetingSum",
    taskId: identity.taskId,
    inputRevision: identity.inputRevision,
    modelRevision: identity.modelRevision,
    designVersion: MEETING_SUM_PIPELINE_DEFINITION.designVersion,
    promptVersion: identity.promptVersion || "meeting-sum-prompts-v1",
    stages: MEETING_SUM_STAGES,
    budget: {
      maxQualityRepairAttempts: Number(identity.maxQualityRepairAttempts
        || MEETING_SUM_PIPELINE_DEFINITION.budget.maxQualityRepairAttempts),
      maxResearchQueries: Number(identity.maxResearchQueries
        || MEETING_SUM_PIPELINE_DEFINITION.budget.maxResearchQueries)
    },
    now: context.now
  });
}

function restoreMeetingSumStage(context, stage) {
  return createMeetingSumCheckpointService(context).restore(stage);
}

async function checkpointMeetingSumStage(context, stage, artifacts = {}, detail = {}) {
  return createMeetingSumCheckpointService(context).save(stage, artifacts, detail);
}

async function checkpointMeetingSumFailure(context, error, detail = {}) {
  return createMeetingSumCheckpointService(context).saveFailure(error, detail);
}

module.exports = {
  MEETING_SUM_STAGES,
  checkpointMeetingSumFailure,
  checkpointMeetingSumStage,
  createMeetingSumCheckpointService,
  restoreMeetingSumStage
};
