"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createResearchInputRevision
} = require("../weekly-financing/weekly-financing-service-utils.js");
const {
  createWeeklyFinancingResearchRunner
} = require("../weekly-financing/weekly-financing-research-runner.js");

test("weekly research resumes a durable Job checkpoint and mirrors new checkpoints", async () => {
  const files = new Map();
  const checkpoints = [];
  const progress = [];
  const digest = { id: "weekly_1", from: "2026-09-28", to: "2026-10-04", variant: "overseas" };
  const prompt = "Research overseas financing";
  const runKey = "weekly:2026-W40:overseas";
  const inputRevision = createResearchInputRevision(digest, prompt, runKey);
  const controller = new AbortController();
  let received;
  const runner = createWeeklyFinancingResearchRunner({
    storage: memoryStorage(files),
    now: () => "2026-10-05T12:00:00.000Z",
    researchService: {
      runWeeklyFinancingResearch: async (options) => {
        received = options;
        await options.checkpoint({ openDeepResearch: { threadId: "thread_next", status: "running" } });
        await options.onHeartbeat({ status: "running", pollCount: 2 });
        return { ok: true, status: "completed", report: "# Report", sources: [] };
      }
    }
  });

  const result = await runner.run({
    digest,
    prompt,
    outputDir: "/reports/weekly_1",
    researchRunKey: runKey,
    context: {
      signal: controller.signal,
      checkpointData: {
        weeklyFinancingResearch: {
          inputRevision,
          openDeepResearch: { threadId: "thread_previous", status: "run_submitted" }
        }
      },
      checkpoint: async (patch) => checkpoints.push(patch),
      reportProgress: (event) => progress.push(event)
    }
  });

  assert.equal(result.ok, true);
  assert.equal(received.signal, controller.signal);
  assert.equal(received.resume.threadId, "thread_previous");
  assert.equal(checkpoints[0].weeklyFinancingResearch.openDeepResearch.threadId, "thread_next");
  assert.equal(checkpoints[0].weeklyFinancingResearch.inputRevision, inputRevision);
  assert.equal(progress[0].monitor.pollCount, 2);
  assert.equal(files.get("/reports/weekly_1/research-report.md").trim(), "# Report");
});

function memoryStorage(files) {
  return {
    join: (...parts) => parts.join("/").replace(/\/+/g, "/"),
    readJson: async (filePath, fallback) => files.has(filePath) ? files.get(filePath) : fallback,
    readText: async (filePath, fallback) => files.has(filePath) ? files.get(filePath) : fallback,
    writeJson: async (filePath, value) => { files.set(filePath, structuredClone(value)); },
    writeText: async (filePath, value) => { files.set(filePath, value); }
  };
}
