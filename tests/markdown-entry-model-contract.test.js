"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { markdownGenerationRevisions } = require("../ai/markdown-entry-model-contract.js");
function revision(patch = {}) { return markdownGenerationRevisions({ config: { model: "m", apiKey: "secret", baseUrl: "https://example.test" }, readRuntimeEnv: () => "", ...patch }); }
test("Markdown generation model contract excludes credential values but binds model endpoint and availability", () => {
  const base = revision();
  assert.deepEqual(revision({ config: { model: "m", apiKey: "rotated", baseUrl: "https://example.test" } }), base);
  for (const patch of [{ model: "other", apiKey: "secret", baseUrl: "https://example.test" }, { model: "m", apiKey: "secret", baseUrl: "https://elsewhere.test" }, { model: "m", baseUrl: "https://example.test" }]) assert.notDeepEqual(revision({ config: patch }), base);
});
test("Markdown prompt and input limits invalidate their own stage only", () => {
  const base = revision();
  const summary = revision({ readRuntimeEnv: key => key === "MARKDOWN_SUMMARY_MAX_INPUT_CHARS" ? "20" : "" });
  assert.equal(summary.polish, base.polish); assert.notEqual(summary.summary, base.summary);
  const polish = revision({ fixedLayoutTypes: "different layout" });
  assert.notEqual(polish.polish, base.polish); assert.equal(polish.summary, base.summary);
});
