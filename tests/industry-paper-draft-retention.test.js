"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPaperDraftStorePort } = require("../industry-paper/paper-draft-store-port.js");
const { buildValidPaperReport } = require("./helpers/industry-paper-fixtures.js");

test("paper draft store keeps a structurally complete draft when a retry returns fewer sections", async () => {
  const existing = paperDraft("old report", buildValidPaperReport(), ["source_old"]);
  const commits = [];
  const port = createPaperDraftStorePort({
    readDraftById: async () => existing,
    commitIngestResultState: async (payload) => {
      commits.push(payload);
      return { ok: true };
    }
  });
  const incoming = paperDraft("new report", partialPaperReport(), ["source_new"]);

  const result = await port.writePaperAnalysisDraft({
    source: { id: "source_new" },
    draft: incoming,
    pipelineItem: { id: "pipeline_new" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.preservedBestDraft, true);
  assert.equal(result.sourceId, "source_old");
  assert.equal(result.draft.companyIntro, existing.companyIntro);
  assert.deepEqual(result.draft.sourceIds, ["source_old", "source_new"]);
  assert.equal(commits.length, 1);
  assert.equal(commits[0].draft.companyIntro, existing.companyIntro);
  assert.equal(result.retainedQuality.presentSections.length, 9);
  assert.equal(result.incomingQuality.presentSections.length, 5);
});

test("paper draft store accepts a retry that preserves the complete structure", async () => {
  const existing = paperDraft("old report", buildValidPaperReport(), ["source_old"]);
  const commits = [];
  const port = createPaperDraftStorePort({
    readDraftById: async () => existing,
    commitIngestResultState: async (payload) => {
      commits.push(payload);
      return { ok: true };
    }
  });
  const incoming = paperDraft(
    "new report",
    buildValidPaperReport().replace("一种兼顾效率和泛化的方法", "一种更清晰的兼顾效率和泛化的方法"),
    ["source_new"]
  );

  const result = await port.writePaperAnalysisDraft({
    source: { id: "source_new" },
    draft: incoming,
    pipelineItem: { id: "pipeline_new" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.preservedBestDraft, undefined);
  assert.equal(commits[0].draft.companyIntro, incoming.companyIntro);
});

function paperDraft(title, companyIntro, sourceIds) {
  return {
    id: "draft_paper",
    title,
    companyIntro,
    sourceIds,
    researchPlan: { paperId: "paper_1" },
    data: { paperId: "paper_1" }
  };
}

function partialPaperReport() {
  return buildValidPaperReport()
    .replace("# 局限、反例与未验证问题", "## 局限、反例与未验证问题")
    .replace("# 工程、行业与商业化启发", "## 工程、行业与商业化启发")
    .replace("# 影响力与引用情况", "## 影响力与引用情况")
    .replace("# 最终评价与跟踪建议", "## 最终评价与跟踪建议");
}
