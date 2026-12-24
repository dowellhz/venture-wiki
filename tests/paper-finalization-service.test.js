"use strict";
const { assertTextFragment } = require("./helpers/text-assertions.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPaperFinalizationService
} = require("../industry-paper/paper-finalization-service.js");
const { buildValidPaperReport } = require("./helpers/industry-paper-fixtures.js");

test("paper finalization uses the configured text model and persists a reusable checkpoint", async () => {
  const requests = [];
  const checkpoints = [];
  let modelRevision = "deepseek:deepseek-chat";
  const context = {
    jobId: "job_paper_1",
    checkpointData: {},
    async checkpoint(patch) {
      checkpoints.push(patch);
      this.checkpointData = { ...this.checkpointData, ...patch };
    }
  };
  const service = createPaperFinalizationService({
    textModelService: {
      isEnabled: () => true,
      generateText: async (request) => {
        requests.push(request);
        return { ok: true, text: buildValidPaperReport(), model: "deepseek-chat" };
      }
    },
    getModelRevision: () => modelRevision,
    now: () => "2026-08-15T04:00:00.000Z"
  });
  const input = {
    paperId: "paper_1",
    paperMetadata: { title: "Readable Paper" },
    parsedPaper: { pages: [{ page: 1, text: "paper evidence" }] },
    draftReport: "研究 Agent 返回的事实报告",
    researchSources: [{ title: "Verified source", url: "https://example.com/verified", summary: "original details" }]
  };

  const first = await service.finalizePaperAnalysis(input, context);
  const resumed = await service.finalizePaperAnalysis({
    ...input,
    researchSources: [{ title: "Verified source", url: "https://example.com/verified", searchSummary: "checkpoint details" }]
  }, context);
  modelRevision = "openai:gpt-4.1";
  const regenerated = await service.finalizePaperAnalysis({
    ...input,
    researchSources: [{ title: "Verified source", url: "https://example.com/verified", searchSummary: "checkpoint details" }]
  }, context);

  assert.equal(first.ok, true);
  assert.equal(first.engine, "configured_text_model");
  assert.equal(resumed.ok, true);
  assert.equal(resumed.checkpointRestored, true);
  assert.equal(regenerated.ok, true);
  assert.equal(regenerated.checkpointRestored, undefined);
  assert.equal(requests.length, 2);
  assert.equal(checkpoints.length, 2);
  assert.match(requests[0].prompt, /必须包含以下一级标题/);
  assert.match(requests[0].prompt, /需要修复的原报告/);
  assertTextFragment(requests[0].prompt, "https://example.com/verified");
  assert.equal(context.checkpointData.paperFinalization.nextStep, "");
});

test("paper finalization records a resumable failure without discarding the research report", async () => {
  const context = {
    checkpointData: {},
    async checkpoint(patch) {
      this.checkpointData = { ...this.checkpointData, ...patch };
    }
  };
  const service = createPaperFinalizationService({
    textModelService: {
      isEnabled: () => true,
      generateText: async () => ({ ok: false, error: "model unavailable" })
    }
  });

  const result = await service.finalizePaperAnalysis({
    paperId: "paper_2",
    paperMetadata: { title: "Failed Finalization" },
    draftReport: "仍然应该保留的研究报告"
  }, context);

  assert.equal(result.ok, false);
  assert.equal(context.checkpointData.paperFinalization.stage, "failed");
  assert.equal(context.checkpointData.paperFinalization.nextStep, "finalized");
  assert.equal(context.checkpointData.paperFinalization.failureReason, "model unavailable");
});
