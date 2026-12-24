"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createAgenticResearchRunner,
  defaultProgressMessage,
  isRetryableAgenticResearchError
} = require("../ai/open-deep-research/agentic-research-runner.js");

test("shared agentic runner reports disabled state and classifies retryable errors", async () => {
  const runner = createAgenticResearchRunner();

  assert.equal(runner.isEnabled(), false);
  await assert.rejects(() => runner.run({ prompt: "x" }), /未启用/);
  assert.equal(isRetryableAgenticResearchError(new Error("fetch failed")), true);
  assert.equal(isRetryableAgenticResearchError(new Error("HTTP 401")), false);
  assert.equal(isRetryableAgenticResearchError(Object.assign(new Error("aborted"), {
    name: "AbortError"
  })), false);
});

test("shared agentic runner preserves maximum heartbeat progress and default messages", async () => {
  const progress = [];
  const runner = createAgenticResearchRunner({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async (input) => {
        input.onHeartbeat({
          status: "researching",
          progress: { phase: "search_web", researchNotes: 4, discoveredSources: 3 }
        });
        input.onHeartbeat({
          status: "completed",
          progress: { reportChars: 1200, researchNotes: 2, discoveredSources: 2 }
        });
        return { report: "done" };
      }
    }
  });

  const result = await runner.run({
    prompt: "research",
    onProgress: (event) => progress.push(event)
  });

  assert.deepEqual(result.researchProgress, {
    researchNotes: 4,
    discoveredSources: 3,
    reportChars: 1200
  });
  assert.match(progress[0].message, /4 组研究笔记/);
  assert.match(progress[1].message, /1200 字符/);
  assert.match(defaultProgressMessage(), /starting/);
});

test("shared agentic runner does not retry a permanent client failure", async () => {
  let attempts = 0;
  const runner = createAgenticResearchRunner({
    retryOptions: { maxAttempts: 3, baseDelayMs: 0 },
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => {
        attempts += 1;
        throw new Error("HTTP 403");
      }
    }
  });

  await assert.rejects(() => runner.run({ prompt: "research" }), /403/);
  assert.equal(attempts, 1);
});
