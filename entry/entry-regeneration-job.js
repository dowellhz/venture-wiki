"use strict";

const { Result } = require("../shared/result.js");

const { ENTRY_REGENERATION_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");

function isEntryRegenerationJob(job = {}) {
  return String(job.type || "") === ENTRY_REGENERATION_JOB_TYPE;
}

async function runEntryRegenerationJob({
  job = {},
  context = {},
  entryWorkflowService,
  wikiLintService,
  readClientState
} = {}) {
  if (!isEntryRegenerationJob(job) || !job.payload) {
    return Result.fail("entry regeneration job required");
  }
  if (typeof entryWorkflowService?.regenerateEntryDraft !== "function") {
    return Result.fail("entry regeneration service unavailable");
  }
  const result = await entryWorkflowService.regenerateEntryDraft({
    ...job.payload,
    autoApprove: true,
    versionReason: "后台恢复重新生成并自动发布",
    versionSource: "regenerate_resume"
  }, context);
  if (!result?.ok || !result.autoApproved) return result;
  result.lint = await wikiLintService?.runLint?.({ actor: "entry.regenerate.resume" });
  if (typeof readClientState === "function") result.state = await readClientState();
  return result;
}

module.exports = {
  ENTRY_REGENERATION_JOB_TYPE,
  isEntryRegenerationJob,
  runEntryRegenerationJob
};
