"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createMonthlyFinancingReportPersistenceService
} = require("../financing-trends/monthly-financing-report-persistence-service.js");

test("monthly financing persistence saves a visible draft before publication", async () => {
  const writes = [];
  const service = createMonthlyFinancingReportPersistenceService({
    store: {
      writeDraftRecord: async (draft) => { writes.push(["draft", draft.id]); return { ok: true }; },
      commitApprovedDraftState: async ({ draftId, entry }) => { writes.push(["publish", draftId, entry.id]); return { ok: true }; }
    },
    linkReportCompanies: async (report) => `${report}\nlinked`,
    buildSummary: () => "summary",
    buildEntry: (input) => ({ ...input, id: input.id }),
    buildDraft: (input) => ({ ...input, id: `draft_${input.id}` }),
    repoRoot: "/repo",
    now: () => "2026-08-18T00:00:00.000Z"
  });
  const input = {
    id: "monthly_ai", title: "AI 月报", report: "body", digest: {}, researchResult: {},
    variant: "ai", variantConfig: {}, outputDir: "/repo/data/report"
  };
  const draft = await service.preserveDraft(input);
  const entry = await service.publish(input);
  assert.equal(draft.linkedReport, "body\nlinked");
  assert.equal(entry.outputPath, "data/report");
  assert.deepEqual(writes, [["draft", "draft_monthly_ai"], ["publish", "draft_monthly_ai", "monthly_ai"]]);
});
