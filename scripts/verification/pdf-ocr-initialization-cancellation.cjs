"use strict";
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { stat } = require("node:fs/promises");
const { createPdfOcrWorkerFactory } = require("../../ingest/material/pdf-ocr-worker-process.js");
const { createLanguageDirectory, createPdfOcrExtractionService } = require("../../ingest/material/pdf-ocr-extraction-service.js");
const { writeStdout, writeStderr } = require("../../shared/cli-output.js");

async function verify() {
  const controller = new AbortController();
  let child, closed = false, directory, status, destroyed = false;
  const createWorker = createPdfOcrWorkerFactory({ forkProcess: (...args) => {
    child = fork(...args); child.once("close", () => { closed = true; }); return child;
  } });
  const service = createPdfOcrExtractionService({
    createParser: () => ({ getInfo: async () => ({ total: 1 }),
      getScreenshot: async () => assert.fail("cancelled initialization must not render"),
      destroy: async () => { destroyed = true; } }),
    languageDirectoryFactory: async options => {
      directory = await createLanguageDirectory(options);
      return { path: directory.path, cleanup: async () => {
        assert.equal(closed, true, "language files must outlive the process");
        await directory.cleanup();
      } };
    },
    createOcrWorker: (langPath, options) => createWorker(langPath, { ...options, onProgress: event => {
      status = event.status; controller.abort();
    } })
  });
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    await assert.rejects(service.extractPdf({ buffer: Buffer.from("parser fixture") }, { signal: controller.signal }), { name: "AbortError" });
    assert.ok(status, "cancellation must be triggered by real Tesseract initialization progress");
    assert.equal(closed, true); assert.equal(destroyed, true);
    assert.equal(child.signalCode, "SIGKILL");
    assert.throws(() => process.kill(child.pid, 0), { code: "ESRCH" });
    await assert.rejects(stat(directory.path), { code: "ENOENT" });
    writeStdout(`PASS real Tesseract initialization cancelled at ${status}; process closed before language cleanup`);
  } finally { clearTimeout(timer); await directory?.cleanup(); }
}
if (require.main === module) verify().catch(error => { writeStderr(error.stack); process.exitCode = 1; });
module.exports = { verify };
