"use strict";

const {
  createPipelineStageCheckpointService
} = require("../shared/pipeline-stage-checkpoint-service.js");
const {
  MEETING_PREP_PIPELINE_DEFINITION
} = require("./meeting-prep-pipeline-definition.js");

const MEETING_PREP_STAGES = MEETING_PREP_PIPELINE_DEFINITION.checkpointStages;

function createMeetingPrepCheckpointService(context = {}) {
  const identity = context.checkpointIdentity || {};
  return createPipelineStageCheckpointService({
    context,
    namespace: "meetingPrep",
    taskId: identity.taskId,
    inputRevision: identity.inputRevision,
    modelRevision: identity.modelRevision,
    designVersion: MEETING_PREP_PIPELINE_DEFINITION.designVersion,
    promptVersion: identity.promptVersion || "meeting-prep-prompts-v1",
    stages: MEETING_PREP_STAGES,
    budget: {
      maxQualityRepairAttempts: Number(identity.maxQualityRepairAttempts
        || MEETING_PREP_PIPELINE_DEFINITION.budget.maxQualityRepairAttempts),
      maxResearchRounds: Number(identity.maxResearchRounds
        || MEETING_PREP_PIPELINE_DEFINITION.budget.maxResearchRounds)
    },
    now: context.now
  });
}

function restoreMeetingPrepStage(context, stage) {
  return createMeetingPrepCheckpointService(context).restore(stage);
}

async function checkpointMeetingPrepStage(context, stage, artifacts = {}, detail = {}) {
  return createMeetingPrepCheckpointService(context).save(stage, artifacts, detail);
}

async function checkpointMeetingPrepFailure(context, error, detail = {}) {
  return createMeetingPrepCheckpointService(context).saveFailure(error, detail);
}

function restoreResourceBundle(checkpointData = {}, identity = null) {
  const legacyBundle = checkpointData?.meetingPrep?.resourceBundle;
  if (legacyBundle && Array.isArray(legacyBundle.resources)) return legacyBundle;
  const checkpoint = checkpointData?.meetingPrep;
  if (!checkpoint || (identity && checkpoint.inputRevision !== identity.inputRevision)) return null;
  const bundle = checkpoint.artifactsByStage?.["resources-collected"]?.resourceBundle;
  return bundle && Array.isArray(bundle.resources) ? bundle : null;
}

async function checkpointResourceBundle(context, resourceBundle) {
  await checkpointMeetingPrepStage(context, "resources-collected", { resourceBundle });
}

module.exports = {
  MEETING_PREP_STAGES,
  checkpointMeetingPrepFailure,
  checkpointMeetingPrepStage,
  checkpointResourceBundle,
  createMeetingPrepCheckpointService,
  restoreMeetingPrepStage,
  restoreResourceBundle
};
