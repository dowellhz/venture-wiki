"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRegenerateEntryCommandService } = require("../entry/regenerate-entry-command-service.js");

test("regenerate entry command executes workflow and summarizes persisted entry", async () => {
  const progress = [];
  const service = createRegenerateEntryCommandService({
    entryWorkflowService: {
      async regenerateEntryDraft(_input, context) {
        context.reportProgress({ message: "补搜完成" });
        return { ok: true, entryId: "entry_1" };
      }
    },
    readEntrySnapshot: async () => ({
      entries: [{ id: "entry_1", title: "Example", sourceIds: ["source_1"], sections: { 本轮融资: "A轮" } }],
      sources: [{ id: "source_1", title: "Source", publicPages: [{}] }]
    }),
    reportProgress: (event) => progress.push(event)
  });

  const result = await service.execute({ entryId: "entry_1", actor: "test" });

  assert.equal(result.ok, true);
  assert.equal(result.sourceCount, 1);
  assert.equal(result.currentFinancing, "A轮");
  assert.equal(result.supplementalAuditEvents, 1);
  assert.equal(progress.length, 1);
});

test("regenerate entry command validates dependencies", () => {
  assert.throws(() => createRegenerateEntryCommandService({}), /entryWorkflowService/);
  assert.throws(() => createRegenerateEntryCommandService({ entryWorkflowService: { regenerateEntryDraft() {} } }), /readEntrySnapshot/);
});

test("regenerate entry command covers fallback ids, missing records and progress classification", async () => {
  const calls = [];
  const service = createRegenerateEntryCommandService({
    entryWorkflowService: {
      async regenerateEntryDraft(input, context) {
        calls.push(input);
        context.reportProgress({ message: "普通进度", detail: "字段质量不足，正在补搜" });
        context.reportProgress({ message: "后期融资核验" });
        return { ok: false, error: "generation failed" };
      }
    },
    readEntrySnapshot: async () => ({ entries: [], sources: [{ id: "orphan" }] })
  });
  const result = await service.execute({ entryId: "missing" });
  assert.deepEqual(calls[0], { entryId: "missing", actor: "system", autoApprove: true });
  assert.equal(result.ok, false);
  assert.equal(result.error, "generation failed");
  assert.equal(result.entryId, "missing");
  assert.equal(result.title, "");
  assert.deepEqual(result.sourceIds, []);
  assert.equal(result.sourceCount, 0);
  assert.equal(result.financingHistory, "");
  assert.equal(result.currentFinancing, "");
  assert.equal(result.supplementalAuditEvents, 2);
});

test("regenerate entry command summarizes source metadata defaults", async () => {
  const service = createRegenerateEntryCommandService({
    entryWorkflowService: { regenerateEntryDraft: async () => ({ ok: true, error: "", entryId: "resolved" }) },
    readEntrySnapshot: async () => ({
      entries: [{ id: "resolved", title: "Resolved", sourceIds: ["s1", "missing"], sections: { 融资历史: "历史" } }],
      sources: [{ id: "s1", title: "Source", channel: "web", sourcePriority: "high" }]
    })
  });
  const result = await service.execute({ entryId: "requested", actor: "admin", autoApprove: false });
  assert.equal(result.entryId, "resolved");
  assert.equal(result.sourceCount, 1);
  assert.deepEqual(result.sourceSummaries[0], {
    id: "s1", title: "Source", channel: "web", sourcePriority: "high", publicPages: 0
  });
});
