"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { externalizeEntryContent, hydrateEntryContent } = require("../entry/entry-content-store.js");
const { createEntryDraftStorePort } = require("../entry/entry-draft-store-port.js");

test("entry content externalization skips unsupported entries and stores long reports", async () => {
  const store = { writeContent: async (_id, _path, text) => ({ ref: "objects/report.md", bytes: text.length }) };
  assert.equal(await externalizeEntryContent(null, store), null);
  const company = { id: "c", type: "公司", companyIntro: "x".repeat(1000) };
  assert.equal((await externalizeEntryContent(company, store, 10)).companyIntro.length, 1000);
  const short = { id: "r", type: "行业", renderMode: "markdown", companyIntro: "short" };
  assert.equal((await externalizeEntryContent(short, store, 10)).companyIntro, "short");
  const long = { id: "r", type: "行业", companyIntro: "x".repeat(600) };
  const result = await externalizeEntryContent(long, store, 500);
  assert.equal(result.companyIntro, undefined);
  assert.equal(result.companyIntroRef, "objects/report.md");
  assert.equal(result.companyIntroPreview.length, 500);

  const weekly = { id: "w", type: "速递", renderMode: "markdown", companyIntro: "y".repeat(600) };
  const weeklyResult = await externalizeEntryContent(weekly, store, 500);
  assert.equal(weeklyResult.companyIntro, undefined);
  assert.equal(weeklyResult.companyIntroRef, "objects/report.md");
  assert.equal(weeklyResult.companyIntroPreview.length, 500);
});

test("entry content hydration reads external text and falls back to previews", async () => {
  assert.equal(await hydrateEntryContent(null, {}), null);
  assert.deepEqual(await hydrateEntryContent({ id: "r" }, { readContent: async () => "x" }), { id: "r" });
  assert.equal((await hydrateEntryContent({ companyIntroRef: "r", companyIntro: "inline" }, { readContent: async () => "external" })).companyIntro, "inline");
  const hydrated = await hydrateEntryContent({ companyIntroRef: "r" }, { readContent: async () => "external" });
  assert.equal(hydrated.companyIntroHydrated, true);
  const failed = await hydrateEntryContent({ companyIntroRef: "r", companyIntroPreview: "preview" }, { readContent: async () => { throw new Error("missing"); } });
  assert.equal(failed.companyIntro, "preview");
  assert.equal(failed.companyIntroHydrateError, "missing");
});

test("entry draft store port maps atomic and split persistence outcomes", async () => {
  const input = { source: { id: "s" }, draft: { id: "d" }, pipelineItem: { id: "p" } };
  let port = createEntryDraftStorePort({ commitIngestResultState: async () => ({ ok: false, error: "atomic" }) });
  assert.equal((await port.writePaperAnalysisDraft(input)).error, "atomic");
  port = createEntryDraftStorePort({ commitIngestResultState: async () => ({ ok: true }) });
  assert.deepEqual(await port.writePaperAnalysisDraft(input), { ok: true, draftId: "d", sourceId: "s" });
  port = createEntryDraftStorePort({ writeSourceRecord: async () => ({ ok: false, error: "source" }) });
  assert.equal((await port.writePaperAnalysisDraft(input)).error, "source");
  port = createEntryDraftStorePort({ writeSourceRecord: async () => ({ ok: true }), writeDraftRecord: async () => ({ ok: false, error: "draft" }) });
  assert.equal((await port.writePaperAnalysisDraft(input)).error, "draft");
  port = createEntryDraftStorePort({ writeDraftRecord: async () => ({ ok: true }) });
  assert.deepEqual(await port.writePaperAnalysisDraft(input), { ok: true, draftId: "d", sourceId: "s" });
  assert.deepEqual(await createEntryDraftStorePort().writePaperAnalysisDraft(input), { ok: true, ...input });
});
