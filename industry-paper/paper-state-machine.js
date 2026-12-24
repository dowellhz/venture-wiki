"use strict";

const { nowIso } = require("./paper-utils.js");

function transitionPaperStatus(paper = {}, nextStatus = "", patch = {}, { now } = {}) {
  const timestamp = nowIso(now || (() => new Date().toISOString()));
  const status = String(nextStatus || "").trim() || paper.status || "submitted";
  const published = isPublishedPaper(paper);
  const mergedData = {
    ...(paper.data && typeof paper.data === "object" ? paper.data : {}),
    ...(patch.data && typeof patch.data === "object" ? patch.data : {})
  };
  const next = {
    ...paper,
    ...patch,
    data: mergedData,
    updatedAt: timestamp
  };
  preservePublishedEntryId(next, paper);
  if (!published || status === "published") {
    next.status = status;
    next.failureReason = status === "failed"
      ? String(patch.failureReason || "论文解读失败")
      : "";
    if (status === "published") {
      next.data = {
        ...mergedData,
        generationAttempt: buildAttempt("completed", status, patch, timestamp)
      };
    }
    return next;
  }
  next.status = "published";
  next.failureReason = "";
  next.data = {
    ...mergedData,
    generationAttempt: buildAttempt(
      status === "failed" ? "failed" : "running",
      status,
      patch,
      timestamp
    )
  };
  return next;
}

function isPublishedPaper(paper = {}) {
  return paper.status === "published" || Boolean(String(paper.finalEntryId || "").trim());
}

function buildAttempt(status, stage, patch, updatedAt) {
  return {
    status,
    stage,
    failedStep: status === "failed" ? String(patch.failedStep || "") : "",
    failureReason: status === "failed" ? String(patch.failureReason || "论文解读失败") : "",
    updatedAt
  };
}

function preservePublishedEntryId(next, current) {
  if (!String(next.finalEntryId || "").trim() && String(current.finalEntryId || "").trim()) {
    next.finalEntryId = current.finalEntryId;
  }
}

module.exports = {
  isPublishedPaper,
  transitionPaperStatus
};
