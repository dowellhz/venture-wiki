"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPaperCheckpointContext
} = require("../industry-paper/paper-checkpoint-context-service.js");

test("paper checkpoint context restores a checkpoint across different background jobs", async () => {
  const paper = {
    id: "paper_1",
    data: {
      workflowCheckpoint: {
        openDeepResearch: { threadId: "thread_1", runId: "run_1" },
        paperResearch: { stage: "failed" }
      }
    }
  };
  const persisted = [];
  const context = createPaperCheckpointContext({
    context: { jobId: "job_retry", checkpointData: null },
    paper,
    persistPaper: async (next) => persisted.push(structuredClone(next))
  });

  assert.equal(context.checkpointData.openDeepResearch.threadId, "thread_1");
  await context.checkpoint({ paperFinalization: { stage: "finalized" } });

  assert.equal(context.checkpointData.paperResearch.stage, "failed");
  assert.equal(context.checkpointData.paperFinalization.stage, "finalized");
  assert.equal(persisted.length, 1);
  assert.equal(
    persisted[0].data.workflowCheckpoint.paperFinalization.stage,
    "finalized"
  );
});

test("current job checkpoint wins over an older paper checkpoint", () => {
  const context = createPaperCheckpointContext({
    context: {
      checkpointData: {
        openDeepResearch: { threadId: "thread_current" }
      }
    },
    paper: {
      data: {
        workflowCheckpoint: {
          openDeepResearch: { threadId: "thread_old" },
          paperResearch: { stage: "researched" }
        }
      }
    }
  });

  assert.equal(context.checkpointData.openDeepResearch.threadId, "thread_current");
  assert.equal(context.checkpointData.paperResearch.stage, "researched");
});
