"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createDocumentExtractionService } = require("../../ingest/material/document-extraction-service.js");
const { execFile } = require("node:child_process");
const { createChildProcessExecutor } = require("../../shared/child-process-executor.js");
const { createDoclingLoader } = require("../../document-loaders/docling-loader.js");
const { extractPdfTextWithPdfium } = require("../../ingest/material/pdf-text-extraction-service.js");
const { writeStdout, writeStderr } = require("../../shared/cli-output.js");

async function verifyParserCancellation(kind) {
  const controller = new AbortController();
  let child, closed = false, closedPromise, temporaryInput;
  const executeFile = createChildProcessExecutor({ execFileImpl: (_file, args, options, callback) => {
    if (kind === "textutil") temporaryInput = path.dirname(args.at(-1));
    assert.equal(options.signal, undefined);
    assert.equal(options.killSignal, "SIGKILL");
    child = execFile(process.execPath, ["-e", "process.stdout.write('ready'); setInterval(() => {}, 1000)"], options, callback);
    closedPromise = new Promise(resolve => child.once("close", (code, signal) => {
      closed = true; resolve({ code, signal });
    }));
    child.stdout.once("data", () => controller.abort());
    return child;
  } });
  try {
    const result = kind === "docling"
      ? createDoclingLoader({ executeFile, resolvePython: () => "fixture", timeoutMs: 2000 }).load("fixture", { signal: controller.signal })
      : kind === "pdfium"
        ? extractPdfTextWithPdfium("fixture", { executeFile, pythonPath: "fixture", timeoutMs: 2000, signal: controller.signal })
        : createDocumentExtractionService({ executeFile, pythonPath: "fixture", doclingLoader: { load: async () => ({ ok: false, error: "disabled fixture" }) } })
          .extractFile({ filename: "fixture.doc", stagedPath: "/fixture-staged", dataBase64: Buffer.from("fixture").toString("base64"), signal: controller.signal });
    await assert.rejects(result, { name: "AbortError" });
    assert.equal(closed, true);
    assert.equal((await closedPromise).signal, "SIGKILL");
    if (temporaryInput) await assert.rejects(fs.stat(temporaryInput), { code: "ENOENT" });
    writeStdout(`PASS ${kind}: cancellation propagated; real subprocess closed before returning`);
  } finally {
    if (child && !closed) { child.kill("SIGKILL"); await closedPromise; }
  }
}
async function verifyNativeWordConversion() {
  if (process.platform !== "darwin") { writeStdout("SKIP native textutil: macOS required"); return; }
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "office-conversion-check-"));
  try {
    const input = path.join(root, "fixture.doc");
    await fs.writeFile(input, "{\\rtf1\\ansi Native legacy conversion retains the document body.}");
    const service = createDocumentExtractionService({ pythonPath: "fixture", doclingLoader: { load: async () => ({ ok: false, error: "disabled fixture" }) } });
    const result = await service.extractFile({ filename: "fixture.doc", stagedPath: input });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.engine, "textutil-fallback");
    assert.match(result.markdown, /Native legacy conversion/);
    writeStdout("PASS native textutil: actual conversion through document entry retained body");
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
async function main() {
  await verifyParserCancellation("docling");
  await verifyParserCancellation("pdfium");
  await verifyParserCancellation("textutil");
  await verifyNativeWordConversion();
}
if (require.main === module) main().catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
