"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createAnalyzeDraftStep } = require("../ingest-pipeline/analyze-draft-step.js");
test("draft builder reuses explicitly supplied draft identity for targeted analysis", async () => {
  let allocations = 0;
  const text = value => String(value || "");
  const step = createAnalyzeDraftStep({
    modelAnalysisService: { analyzeMaterial: async () => ({ type: "资料", title: "Material", summary: "summary", sections: {} }) },
    templates: { 资料: [] }, investmentFieldTaxonomy: [],
    normalizer: { summarize: text, cleanText: text, ensureDetailedCompanyIntro: text, normalizeWikiText: text },
    id: () => `draft-${++allocations}`, now: () => "2026-09-29T00:00:00Z",
    normalizeType: value => value, inferType: () => "资料", inferTitle: () => "Material",
    selectSectionsForAnalysis: () => ({}), syncCompanyIntroSection: (_type, sections) => sections,
    getCompanyTaxonomyFromState: () => [],
    buildSourceRecord: ({ sourceId }) => ({ id: sourceId, parsedText: "evidence" }),
    buildDraftRecord: ({ draftId, sourceId, type }) => ({ id: draftId, type, title: "Material", sourceIds: [sourceId], sections: {} })
  });
  const run = draftId => step.analyzeAndBuildDraft({ state: {}, repo: { draftCount: () => 0 },
    material: { title: "Material", text: "evidence" }, options: {}, sourceId: "source", draftId });
  const initial = await run();
  assert.equal(initial.draft.id, "draft-1");
  const updated = await run(initial.draft.id);
  assert.equal(updated.draft.id, initial.draft.id);
  assert.deepEqual(updated.draft.sourceIds, ["source"]);
  assert.equal(allocations, 1, "targeted construction must not allocate a second draft");
});
