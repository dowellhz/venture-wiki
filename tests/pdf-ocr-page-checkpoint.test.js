"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPdfOcrPageCheckpoint } = require("../ingest/material/pdf-ocr-page-checkpoint.js");
const { createPdfOcrExtractionService } = require("../ingest/material/pdf-ocr-extraction-service.js");
function persistence() {
  let saved = {};
  return { context: () => ({ jobId: "ocr-job", checkpointData: structuredClone(saved), checkpoint: async patch => {
    saved = { ...saved, ...structuredClone(patch) }; return { ok: true };
  } }), corrupt() { Object.values(saved)[0].artifactsByStage.page_1.result.page = 2; } };
}
function fixture({ recognize, renderScale, recognitionVersion, onRender = () => {}, onWorker = () => {} }) {
  return createPdfOcrExtractionService({
    renderScale, recognitionVersion, renderBatchSize: 1,
    createParser: () => ({ getInfo: async () => ({ total: 2 }), getScreenshot: async ({ partial }) => {
      onRender(partial); return { pages: partial.map(page => ({ pageNumber: page, data: Buffer.from(String(page)) })) };
    }, destroy: async () => {} }),
    createOcrWorker: async () => { onWorker(); return { recognize, terminate: async () => {} }; },
    languageDirectoryFactory: async () => ({ path: "/fixture", cleanup: async () => {} })
  });
}
const text = "Enterprise software research with reusable evidence. ".repeat(5);
const input = { buffer: Buffer.from("PDF fixture") };

test("OCR resumes only missing pages after a later-page failure and avoids a worker for complete results", async () => {
  const saved = persistence(); const calls = []; let workers = 0; let fail = true;
  const recognize = async image => {
    const page = Number(image.toString()); calls.push(page);
    if (page === 2 && fail) { fail = false; throw new Error("interrupted"); }
    return { data: { text } };
  };
  const create = () => fixture({ recognize, onWorker: () => workers++ });
  const first = await create().extractPdf(input, saved.context());
  assert.equal(first.ok, false); assert.equal(first.partialExtraction.pages[0].page, 1);
  const second = await create().extractPdf(input, saved.context());
  assert.equal(second.ok, true); assert.deepEqual(calls, [1, 2, 2]);
  const third = await create().extractPdf(input, saved.context());
  assert.equal(third.ok, true); assert.equal(workers, 2); assert.deepEqual(third.pages, second.pages);
});

test("OCR binds page receipts to document bytes and engine/render revisions", async () => {
  const saved = persistence(); let calls = 0;
  const recognize = async () => { calls++; return { data: { text } }; };
  for (const [buffer, renderScale, recognitionVersion] of [
    ["A", 2, "v1"], ["A", 2, "v1"], ["B", 2, "v1"], ["B", 3, "v1"], ["B", 3, "v2"]
  ]) assert.equal((await fixture({ recognize, renderScale, recognitionVersion }).extractPdf({ buffer: Buffer.from(buffer) }, saved.context())).ok, true);
  assert.equal(calls, 8);
});

test("OCR rejects corrupt recovery before recognition and stops on unconfirmed saves while preserving text", async () => {
  const saved = persistence(); let calls = 0;
  const recognize = async () => { calls++; return { data: { text } }; };
  await fixture({ recognize }).extractPdf(input, saved.context()); saved.corrupt();
  const corrupt = await fixture({ recognize }).extractPdf(input, saved.context());
  assert.equal(corrupt.code, "PDF_OCR_RESTORE_UNCONFIRMED"); assert.equal(calls, 2);
  const failed = await fixture({ recognize }).extractPdf(input, { jobId: "task", checkpoint: async () => ({ ok: false, error: "lost lease" }) });
  assert.equal(failed.code, "PDF_OCR_CHECKPOINT_UNCONFIRMED"); assert.equal(calls, 3);
  assert.equal(failed.partialExtraction.pages.length, 1); assert.match(failed.partialExtraction.text, /Enterprise/);
});

test("page checkpoint permits empty recognized pages but validates their identity", async () => {
  assert.equal(createPdfOcrPageCheckpoint({ ...input, revision: "v1" }), null);
  const saved = persistence();
  const checkpoint = () => createPdfOcrPageCheckpoint({ ...input, revision: "v1", context: saved.context() });
  await checkpoint()(1).save({ page: 1, text: "" });
  assert.deepEqual(await checkpoint()(1).restore(), { page: 1, text: "" });
  await assert.rejects(checkpoint()(1).save({ page: 2, text }), /不匹配/);
});
