"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createWeeklyFinancingResearchRunner
} = require("../weekly-financing/weekly-financing-research-runner.js");
const {
  createResearchInputRevision,
  digestPaths
} = require("../weekly-financing/weekly-financing-service-utils.js");

test("weekly research keeps model checkpoints when raw research is restored", async () => {
  const json = new Map();
  const text = new Map();
  const storage = {
    join: (...parts) => parts.join("/"),
    readJson: async (path, fallback) => structuredClone(json.get(path) ?? fallback),
    writeJson: async (path, value) => { json.set(path, structuredClone(value)); },
    readText: async (path, fallback) => text.get(path) ?? fallback,
    writeText: async (path, value) => { text.set(path, value); }
  };
  const digest = { id: "weekly_1", from: "2026-09-21", to: "2026-09-27", variant: "ai" };
  const prompt = "stable weekly prompt";
  const outputDir = "/weekly/run";
  const paths = digestPaths(outputDir, storage);
  const inputRevision = createResearchInputRevision(digest, prompt, "");
  json.set(paths.researchRawResult, { inputRevision, threadId: "thread-1" });
  json.set(paths.researchRawSources, []);
  text.set(paths.researchRawReport, "restored raw report");
  json.set(paths.researchCheckpoint, {
    inputRevision,
    markdownModel_existing: { stage: "response" }
  });
  const runner = createWeeklyFinancingResearchRunner({
    storage,
    researchService: {
      runWeeklyFinancingResearch: async (input) => {
        assert.equal(input.restoredResearch.report, "restored raw report");
        assert.match(input.executionContext.jobId, /^weekly-financing-research:/);
        assert.deepEqual(input.executionContext.checkpointData.markdownModel_existing, { stage: "response" });
        await Promise.all([
          input.checkpoint({ openDeepResearch: { status: "completed" } }),
          input.executionContext.checkpoint({ markdownModel_next: { stage: "response" } })
        ]);
        return { ok: true, report: "final report", sources: [] };
      }
    }
  });

  const result = await runner.run({ digest, prompt, outputDir });
  const saved = json.get(paths.researchCheckpoint);
  assert.equal(result.ok, true);
  assert.equal(saved.inputRevision, inputRevision);
  assert.equal(saved.openDeepResearch.status, "completed");
  assert.equal(saved.markdownModel_existing.stage, "response");
  assert.equal(saved.markdownModel_next.stage, "response");
});

test("weekly research does not expose an unconfirmed checkpoint in memory", async () => {
  const json = new Map();
  let writes = 0;
  const storage = {
    join: (...parts) => parts.join("/"),
    readJson: async (path, fallback) => structuredClone(json.get(path) ?? fallback),
    writeJson: async (path, value) => {
      writes += 1;
      if (path.endsWith("research-checkpoint.json") && writes === 1) throw new Error("disk unavailable");
      json.set(path, structuredClone(value));
    },
    readText: async (_path, fallback) => fallback,
    writeText: async () => {}
  };
  const runner = createWeeklyFinancingResearchRunner({
    storage,
    researchService: {
      runWeeklyFinancingResearch: async (input) => {
        await assert.rejects(
          input.executionContext.checkpoint({ structuredJson_unconfirmed: { stage: "response" } }),
          /disk unavailable/
        );
        assert.equal(input.executionContext.checkpointData.structuredJson_unconfirmed, undefined);
        return { ok: true, report: "retained report", sources: [] };
      }
    }
  });

  assert.equal((await runner.run({
    digest: { id: "weekly_2", from: "2026-09-21", to: "2026-09-27", variant: "ai" },
    prompt: "stable prompt",
    outputDir: "/weekly/failure"
  })).ok, true);
});
