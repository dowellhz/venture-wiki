"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { extractResearchProgress } = require("../ai/open-deep-research-client.js");

test("open deep research progress exposes graph phase notes and sources without metadata", () => {
  const result = extractResearchProgress({
    next: ["research_supervisor"],
    tasks: [{ name: "search_web" }],
    metadata: {
      step: 3,
      api_key: "must-not-leak"
    },
    values: {
      research_brief: "研究计划",
      raw_notes: [
        "来源 https://example.com/a",
        { text: "补充 https://example.com/b 和 https://example.com/a" }
      ],
      supervisor_messages: [{}, {}, {}]
    }
  });
  assert.equal(result.status, "researching");
  assert.equal(result.progress.phase, "search_web");
  assert.equal(result.progress.step, 3);
  assert.equal(result.progress.researchNotes, 2);
  assert.equal(result.progress.discoveredSources, 2);
  assert.equal(result.progress.supervisorMessages, 3);
  assert.equal(Object.hasOwn(result.progress, "metadata"), false);
});

test("open deep research progress reports final report readiness", () => {
  const result = extractResearchProgress({
    metadata: { step: 8 },
    values: { final_report: "完整报告" }
  });
  assert.equal(result.status, "report_ready");
  assert.equal(result.progress.phase, "final_report");
  assert.equal(result.progress.reportChars, 4);
});
