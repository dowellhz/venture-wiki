"use strict";

function financingRadarCandidateWorkGuard(candidate = {}) {
  const work = candidate.workflowWork && typeof candidate.workflowWork === "object"
    ? candidate.workflowWork
    : {};
  const version = Number(work.version);
  return {
    leaseId: String(work.leaseId || "").trim(),
    version: Number.isSafeInteger(version) && version >= 0 ? version : -1
  };
}

function financingRadarCandidateNextAction(candidate = {}) {
  const workflow = candidate.workflow && typeof candidate.workflow === "object"
    ? candidate.workflow
    : {};
  if (["published", "archived", "failed"].includes(String(workflow.outcome || ""))) return "";
  if (Object.prototype.hasOwnProperty.call(workflow, "nextAction")) {
    return String(workflow.nextAction || "").trim();
  }
  return "evaluate_evidence";
}

function financingRadarCandidateUpdatedAt(candidate = {}, dateOrNull) {
  const values = [
    candidate.updatedAt,
    candidate.autoIngestAt,
    candidate.workflow?.updatedAt,
    candidate.createdAt
  ].map((value) => dateOrNull(value)).filter(Boolean);
  if (!values.length) return null;
  return values.reduce((latest, value) => (
    Date.parse(value) > Date.parse(latest) ? value : latest
  ));
}

module.exports = {
  financingRadarCandidateNextAction,
  financingRadarCandidateUpdatedAt,
  financingRadarCandidateWorkGuard
};
