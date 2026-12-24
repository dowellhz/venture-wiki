"use strict";

const { Result } = require("../../shared/result.js");

const MEETING_PREP_STAGES = Object.freeze({
  CONFIRM_MATERIAL: "confirm_material",
  AWAIT_MATERIAL: "await_material"
});

const MEETING_PREP_EVENTS = Object.freeze({
  REQUEST_MATERIAL: "request_material",
  SKIP_MATERIAL: "skip_material",
  ATTACH_MATERIAL: "attach_material",
  CANCEL: "cancel"
});

const TRANSITIONS = Object.freeze({
  [MEETING_PREP_STAGES.CONFIRM_MATERIAL]: Object.freeze({
    [MEETING_PREP_EVENTS.REQUEST_MATERIAL]: MEETING_PREP_STAGES.AWAIT_MATERIAL,
    [MEETING_PREP_EVENTS.SKIP_MATERIAL]: "ready",
    [MEETING_PREP_EVENTS.ATTACH_MATERIAL]: "ready",
    [MEETING_PREP_EVENTS.CANCEL]: "cancelled"
  }),
  [MEETING_PREP_STAGES.AWAIT_MATERIAL]: Object.freeze({
    [MEETING_PREP_EVENTS.SKIP_MATERIAL]: "ready",
    [MEETING_PREP_EVENTS.ATTACH_MATERIAL]: "ready",
    [MEETING_PREP_EVENTS.CANCEL]: "cancelled"
  })
});

function transitionMeetingPrepConversation(pending = {}, event) {
  const stage = pending.stage || MEETING_PREP_STAGES.CONFIRM_MATERIAL;
  const nextStage = TRANSITIONS[stage]?.[event];
  if (!nextStage) return Result.fail(`不支持的预研会话状态变更：${stage} -> ${event}`);
  return Result.ok({ pending: { ...pending, stage: nextStage }, stage: nextStage });
}

module.exports = {
  MEETING_PREP_EVENTS,
  MEETING_PREP_STAGES,
  transitionMeetingPrepConversation
};
