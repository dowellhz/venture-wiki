"use strict";

const { createHash } = require("node:crypto");

function resolvePaperJobPayload(jobId, payload = {}) {
  const existingId = String(payload.paperId || "").trim();
  return {
    ...payload,
    paperId: existingId || createPaperIdFromJobId(jobId)
  };
}

function createPaperIdFromJobId(jobId) {
  const stableJobId = String(jobId || "").trim();
  if (!stableJobId) throw new Error("jobId 不能为空");
  const digest = createHash("sha256").update(stableJobId).digest("hex").slice(0, 24);
  return `paper_job_${digest}`;
}

module.exports = {
  createPaperIdFromJobId,
  resolvePaperJobPayload
};
