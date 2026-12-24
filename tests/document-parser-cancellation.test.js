"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDoclingLoader } = require("../document-loaders/docling-loader.js");
const { extractPdfTextWithPdfium, extractPdfTextWithPdfParse } = require("../ingest/material/pdf-text-extraction-service.js");
const { extractPdfDocument } = require("../ingest/material/pdf-document-extraction-service.js");
const text = "Enterprise software research with verified evidence. ".repeat(5);
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

test("Docling and PDFium forward cancellation and reject late success", async () => {
  for (const kind of ["docling", "pdfium"]) {
    const controller = new AbortController(); let calls = 0;
    const executeFile = async (_file, _args, options) => {
      calls++; assert.equal(options.signal, controller.signal); assert.equal(options.killSignal, "SIGKILL");
      controller.abort(); return { stdout: JSON.stringify({ markdown: text, pages: [{ page: 1, text }] }) };
    };
    const run = kind === "docling"
      ? () => createDoclingLoader({ executeFile, resolvePython: () => "/fixture" }).load("file", { signal: controller.signal })
      : () => extractPdfTextWithPdfium("file", { executeFile, pythonPath: "/fixture", signal: controller.signal });
    await assert.rejects(run(), { name: "AbortError" });
    await assert.rejects(run(), { name: "AbortError" }); assert.equal(calls, 1);
  }
});

test("parser normal success and ordinary failures retain their Result contracts", async () => {
  const loader = createDoclingLoader({ resolvePython: () => "/fixture", executeFile: async () => ({ stdout: JSON.stringify({ markdown: text }) }) });
  assert.equal((await loader.load("file")).markdown, text.trim());
  const failure = createDoclingLoader({ resolvePython: () => "/fixture", executeFile: async () => { throw new Error("broken"); } });
  assert.match((await failure.load("file")).error, /broken/);
  const result = await extractPdfTextWithPdfium("file", { executeFile: async () => ({ stdout: JSON.stringify({ pages: [{page: 1, text}] }) }) });
  assert.equal(result.ok, true);
});

test("PDF text parsing interrupts pending extraction and cleans late parser resources", async () => {
  const controller = new AbortController(); const started = deferred(); const finished = deferred(); const late = deferred(); let ready = false;
  const result = extractPdfTextWithPdfParse(Buffer.from("fixture"), { signal: controller.signal, createParser: () => ({
    getText: async () => { started.resolve(); await finished.promise; ready = true; return {text}; },
    destroy: async () => { if (ready) late.resolve(); }
  }) });
  const rejected = assert.rejects(result, { name: "AbortError" });
  await started.promise; controller.abort(); await rejected; finished.resolve(); await late.promise;
});

test("PDF cancellation waits for both initial parsers and does not start OCR or PDFium", async () => {
  const controller = new AbortController(); const started = deferred(); const stopped = deferred(); let settled = false;
  const result = extractPdfDocument({ tempDir: "/fixture", inputPath: "/fixture/pdf", buffer: Buffer.from("fixture"), signal: controller.signal,
    pdfTextExtractor: async (_buffer, options) => { assert.equal(options.signal, controller.signal); throw Object.assign(new Error("cancelled"), { name: "AbortError" }); },
    doclingLoader: { load: async (_file, options) => { assert.equal(options.signal, controller.signal); started.resolve(); await stopped.promise; return {ok: false}; } },
    pdfOcrExtractor: { extractPdf: () => assert.fail("must not start OCR") }, pdfiumTextExtractor: () => assert.fail("must not start PDFium")
  }).finally(() => { settled = true; });
  const rejected = assert.rejects(result, { name: "AbortError" });
  await started.promise; controller.abort(); await Promise.resolve(); assert.equal(settled, false);
  stopped.resolve(); await rejected;
});
