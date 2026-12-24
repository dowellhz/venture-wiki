"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMarkdownEntryAiService } = require("../ai/markdown-entry-ai-service.js");
function fixture() {
  let calls = 0, saved = {};
  const service = createMarkdownEntryAiService({ getModelConfig: () => ({ model: "m", apiKey: "key", baseUrl: "https://example.test" }),
    appendAuditEvent: async type => { if (type.endsWith(".success")) throw new Error("audit offline"); },
    isAbortError: () => false, readRuntimeEnv: () => "", recordUsage: async () => {},
    fetchImpl: async () => { calls++; return { ok: true, json: async () => ({ choices: [{ message: { content: "# Complete body" } }] }) }; }
  });
  const context = () => ({ jobId: "job", checkpointData: structuredClone(saved), checkpoint: async value => { saved = { ...saved, ...structuredClone(value) }; return { ok: true }; } });
  return { service, context, calls: () => calls, saved: () => saved };
}
test("Markdown polish and summary keep successful output when success audit fails, then restore independently", async () => {
  const f = fixture(), payload = { markdown: "source", title: "report", type: "行业" };
  for (const operation of ["polishMarkdownEntry", "summarizeMarkdownEntry"]) {
    const context = f.context(); assert.equal(await f.service[operation](payload, context), "# Complete body");
    assert(context.modelCallWarnings.some(item => item.code === "MARKDOWN_SUCCESS_AUDIT_UNCONFIRMED"));
    assert.equal(await f.service[operation](payload, f.context()), "# Complete body");
  }
  assert.equal(f.calls(), 2);
});
test("summary restore failure propagates instead of becoming an empty fallback", async () => {
  const f = fixture(), payload = { markdown: "source" };
  await f.service.summarizeMarkdownEntry(payload, f.context());
  Object.values(f.saved())[0].artifactsByStage.response.result.value = null;
  await assert.rejects(f.service.summarizeMarkdownEntry(payload, f.context()), { code: "MARKDOWN_MODEL_RESTORE_UNCONFIRMED" }); assert.equal(f.calls(), 1);
});
