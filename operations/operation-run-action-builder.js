"use strict";

const VIEW_ACTIONS = Object.freeze({
  admin: "查看质量治理",
  radar: "查看融资雷达",
  "us-radar": "查看海外融资雷达",
  ingest: "查看批量入库"
});

function buildOperationRunActions({
  entryId = "",
  entryTitle = "",
  draftId = "",
  outcome = "",
  sourceView = "",
  cancelJobId = ""
} = {}) {
  const actions = [];
  appendAction(actions, {
    type: "open_entry",
    targetId: text(entryId),
    targetTitle: text(entryTitle),
    label: "查看关联条目"
  });
  if (text(outcome) === "draft_blocked") {
    appendAction(actions, {
      type: "open_draft",
      targetId: text(draftId),
      targetTitle: text(entryTitle),
      label: "查看保留草稿"
    });
  }
  const view = text(sourceView);
  if (VIEW_ACTIONS[view]) {
    appendAction(actions, {
      type: "open_view",
      targetId: view,
      label: VIEW_ACTIONS[view]
    });
  }
  appendAction(actions, {
    type: "cancel_job",
    targetId: text(cancelJobId),
    label: "终止任务"
  });
  return actions;
}

function appendAction(actions, value = {}) {
  const type = text(value.type);
  const targetId = text(value.targetId);
  if (!type || !targetId) return;
  const id = `${type}:${targetId}`;
  if (actions.some((item) => item.id === id)) return;
  actions.push({
    id,
    type,
    targetId,
    label: text(value.label),
    ...(text(value.targetTitle) ? { targetTitle: text(value.targetTitle) } : {})
  });
}

function text(value) {
  return String(value || "").trim().slice(0, 240);
}

module.exports = {
  buildOperationRunActions
};
