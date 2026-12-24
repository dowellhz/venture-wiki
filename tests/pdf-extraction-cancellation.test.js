"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getEventListeners } = require("node:events");
const { runCancellablePdfOperation, oncePdfCleanup } = require("../ingest/material/pdf-extraction-cancellation.js");
const { createPdfOcrExtractionService } = require("../ingest/material/pdf-ocr-extraction-service.js");
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

test("PDF cancellation releases a pending operation and unregisters listeners with idempotent cleanup", async () => {
  const controller = new AbortController(); const started = deferred(); let cancellations = 0;
  const cancel = oncePdfCleanup(async () => { cancellations++; });
  const result = runCancellablePdfOperation(() => { started.resolve(); return new Promise(() => {}); }, { signal: controller.signal, cancel });
  const rejected = assert.rejects(result, { name: "AbortError" });
  await started.promise; controller.abort(); await rejected; await cancel();
  assert.equal(cancellations, 1); assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("PDF cancellation leaves successful operations intact and never starts already cancelled work", async () => {
  const controller = new AbortController();
  assert.equal(await runCancellablePdfOperation(async () => "done", { signal: controller.signal }), "done");
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  controller.abort();
  await assert.rejects(runCancellablePdfOperation(() => assert.fail("started cancelled work"), { signal: controller.signal }), { name: "AbortError" });
});

test("OCR cancellation interrupts recognition, keeps confirmed pages and resumes only the unfinished page", async () => {
  const started = deferred(); const controller = new AbortController(); const calls = [];
  let saved = {}; let terminated = 0; let destroyed = 0; let cleaned = 0;
  const context = signal => ({ jobId: "task", signal, checkpointData: structuredClone(saved), checkpoint: async patch => {
    saved = { ...saved, ...structuredClone(patch) }; return { ok: true };
  } });
  const service = block => createPdfOcrExtractionService({ renderBatchSize: 1,
    createParser: () => ({ getInfo: async () => ({ total: 2 }), getScreenshot: async ({partial}) => ({ pages: partial.map(page => ({ pageNumber: page, data: Buffer.from(String(page)) })) }), destroy: async () => { destroyed++; } }),
    createOcrWorker: async () => ({ recognize: async image => {
      const page = Number(image.toString()); calls.push(page);
      if (block && page === 2) { started.resolve(); return new Promise(() => {}); }
      return { data: { text: "Retained enterprise research and verified source material. ".repeat(5) } };
    }, terminate: async () => { terminated++; } }),
    languageDirectoryFactory: async () => ({ path: "/fixture", cleanup: async () => { cleaned++; } })
  });
  const input = { buffer: Buffer.from("fixture") };
  const result = service(true).extractPdf(input, context(controller.signal));
  const rejected = assert.rejects(result, error => {
    assert.equal(error.name, "AbortError"); assert.equal(error.partialExtraction.pages.length, 1); return true;
  });
  await started.promise; controller.abort(); await rejected;
  assert.deepEqual([terminated, destroyed, cleaned], [1, 1, 1]);
  assert.equal((await service(false).extractPdf(input, context())).ok, true);
  assert.deepEqual(calls, [1, 2, 2]);
});

test("OCR cancellation interrupts rendering and does not start recognition", async () => {
  const controller = new AbortController(); const started = deferred(); let destroyed = 0;
  const service = createPdfOcrExtractionService({
    createParser: () => ({ getInfo: async () => ({ total: 1 }), getScreenshot: () => { started.resolve(); return new Promise(() => {}); }, destroy: async () => { destroyed++; } }),
    createOcrWorker: async () => ({ recognize: async () => assert.fail("must not recognize"), terminate: async () => {} }),
    languageDirectoryFactory: async () => ({ path: "/fixture", cleanup: async () => {} })
  });
  const result = service.extractPdf({ buffer: Buffer.from("fixture") }, { signal: controller.signal });
  const rejected = assert.rejects(result, { name: "AbortError" });
  await started.promise; controller.abort(); await rejected; assert.equal(destroyed, 1);
});

test("OCR cleans a PDF document that finishes loading after cancellation", async () => {
  const controller = new AbortController(); const started = deferred(); const loaded = deferred(); const cleanedLate = deferred();
  let ready = false; let initialCleanup = 0;
  const service = createPdfOcrExtractionService({
    createParser: () => ({ getInfo: async () => {
      started.resolve(); await loaded.promise; ready = true; return { total: 1 };
    }, destroy: async () => {
      if (ready) cleanedLate.resolve(); else initialCleanup++;
    } }), createOcrWorker: async () => assert.fail("must not start OCR after cancelled metadata load")
  });
  const result = service.extractPdf({ buffer: Buffer.from("fixture") }, { signal: controller.signal });
  const rejected = assert.rejects(result, { name: "AbortError" });
  await started.promise; controller.abort(); await rejected;
  assert.equal(initialCleanup, 1);
  loaded.resolve(); await cleanedLate.promise;
});

test("language staging waits for both copies before cleaning a failed or cancelled directory", async () => {
  const { createLanguageDirectory } = require("../ingest/material/pdf-ocr-extraction-service.js");
  for (const abort of [false, true]) {
    const controller = new AbortController(); const copied = deferred(); const started = deferred(); let cleaned = 0;
    const result = createLanguageDirectory({ signal: controller.signal, makeDirectory: async () => "/fixture",
      copy: async language => {
        if (language.code === "chi_sim") throw new Error("copy failed");
        started.resolve(); await copied.promise;
      }, remove: async () => { cleaned++; }
    });
    const rejected = assert.rejects(result, abort ? { name: "AbortError" } : /copy failed/);
    await started.promise; if (abort) controller.abort();
    assert.equal(cleaned, 0); copied.resolve(); await rejected; assert.equal(cleaned, 1);
  }
});
