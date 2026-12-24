"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { extractLegacyWordFile } = require("../ingest/material/legacy-word-extraction.js");
const { createDocumentExtractionService, collectExtractedAssets } = require("../ingest/material/document-extraction-service.js");
const { extractPptxFallback } = require("../ingest/material/pptx-fallback-extraction-service.js");
const base = { filename: "report.doc", ext: ".doc", inputPath: "/fixture/input", tempDir: "/fixture", stagedPath: "/staged", textutilPath: "/textutil" };

test("legacy Word conversion passes owned cancellation and only reads confirmed conversion output", async () => {
  const controller = new AbortController(); const calls = [];
  const result = await extractLegacyWordFile({ ...base, signal: controller.signal,
    executeFile: async (file, args, options) => {
      calls.push("execute"); assert.equal(file, "/textutil"); assert.equal(args[3], "/fixture/report.txt");
      assert.equal(options.signal, controller.signal); assert.equal(options.killSignal, "SIGKILL");
    }, readText: async (file, options) => { calls.push("read"); assert.equal(file, "/fixture/report.txt"); assert.equal(options.signal, controller.signal); return "body"; },
    buildSuccess: (filename, text, engine, assets, stagedPath) => ({ filename, text, engine, assets, stagedPath })
  });
  assert.deepEqual(calls, ["execute", "read"]); assert.equal(result.text, "body"); assert.equal(result.stagedPath, "/staged");
});

test("legacy Word cancellation refuses late conversion and read results", async () => {
  for (const phase of ["execute", "read"]) {
    const controller = new AbortController();
    await assert.rejects(extractLegacyWordFile({ ...base, signal: controller.signal,
      executeFile: async () => { if (phase === "execute") controller.abort(); },
      readText: async () => { assert.equal(phase, "read"); controller.abort(); return "late body"; },
      buildSuccess: () => assert.fail("must not publish cancelled conversion")
    }), { name: "AbortError" });
  }
});

test("pre-cancelled extraction rejects before payload access, source reads or asset traversal", async () => {
  const controller = new AbortController(); controller.abort();
  const service = createDocumentExtractionService({ pythonPath: "/fixture", doclingLoader: {}, pdfOcrExtractor: {} });
  const payload = { signal: controller.signal, get filename() { throw new Error("cancelled extraction accessed payload"); }, get dataBase64() { throw new Error("cancelled extraction read source"); } };
  await assert.rejects(service.extractFile(payload), { name: "AbortError" });
  await assert.rejects(service.describeInput(payload), { name: "AbortError" });
  await assert.rejects(collectExtractedAssets("/must-not-read", { signal: controller.signal }), { name: "AbortError" });
});

test("PPTX fallback forwards cancellation to media writes and rejects late output", async () => {
  const controller = new AbortController();
  await assert.rejects(extractPptxFallback(Buffer.from("fixture"), "/fixture", { signal: controller.signal,
    unzip: () => new Map(), writeMedia: async (_entries, _directory, options) => { assert.equal(options.signal, controller.signal); controller.abort(); }
  }), { name: "AbortError" });
  await assert.rejects(extractPptxFallback(Buffer.from("fixture"), "/fixture", { signal: controller.signal, unzip: () => assert.fail("must not unzip") }), { name: "AbortError" });
});
