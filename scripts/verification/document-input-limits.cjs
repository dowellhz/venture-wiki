"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const { createDocumentExtractionService } = require("../../ingest/material/document-extraction-service.js");
const { createDocumentInputReader } = require("../../ingest/material/document-input-reader.js");
const { readBoundedFile } = require("../../shared/bounded-file-reader.js");
const { executeChildProcess } = require("../../shared/child-process-executor.js");
const { writeStdout, writeStderr } = require("../../shared/cli-output.js");
async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "document-input-limits-"));
  try {
    const large = path.join(root, "large.pdf"), small = path.join(root, "small.txt");
    await fs.writeFile(large, ""); await fs.truncate(large, 64 * 1024 * 1024 + 1);
    await fs.writeFile(small, "original body");
    const dependencies = { pythonPath: "unused", doclingLoader: { load: async () => assert.fail("must not invoke a parser") },
      pdfTextExtractor: async () => assert.fail("must not parse oversize input") };
    const normal = createDocumentExtractionService(dependencies);
    for (const method of ["extractFile", "describeInput"]) {
      const rejected = await normal[method]({filename: "large.pdf", stagedPath: large});
      assert.equal(rejected.code, "DOCUMENT_INPUT_TOO_LARGE");
    }
    assert.equal((await fs.stat(large)).size, 64 * 1024 * 1024 + 1);
    const constrained = createDocumentExtractionService({...dependencies, maxInputBytes: 16});
    const payload = {filename: "small.txt", stagedPath: small};
    const revision = await normal.describeInput(payload);
    assert.equal((await constrained.describeInput(payload)).inputRevision, revision.inputRevision);
    const parsed = await constrained.extractFile(payload); assert.equal(parsed.ok, true); assert.match(parsed.markdown, /original body/);
    assert.equal((await constrained.extractFile({...payload, dataBase64: Buffer.alloc(17, 65).toString("base64")})).code, "DOCUMENT_INPUT_TOO_LARGE");
    assert.equal(await fs.readFile(small, "utf8"), "original body");
    writeStdout("PASS file/base64 admission: sparse oversized input rejected; original preserved; matching input revision retained");
    await fs.writeFile(small, "abc");
    const readDocumentInput = createDocumentInputReader({maxBytes: 100, readBytes: (file, max, options) => readBoundedFile(file, max, {
      ...options, openFile: async (...args) => {
        const handle = await fs.open(...args);
        return {stat: async () => {const before = await handle.stat(); await fs.appendFile(file, "XYZ"); return before;},
          read: handle.read.bind(handle), close: handle.close.bind(handle)};
      }
    })});
    const changing = createDocumentExtractionService({...dependencies, readDocumentInput});
    assert.equal((await changing.extractFile(payload)).code, "FILE_READ_CHANGED");
    assert.equal(await fs.readFile(small, "utf8"), "abcXYZ");
    writeStdout("PASS actual growth after stat rejected without returning a partial document");
    if (process.platform !== "win32") {
      const fifo = path.join(root, "input.fifo");
      await executeChildProcess("python3", ["-c", "import os,sys; os.mkfifo(sys.argv[1])", fifo], {timeout: 5000, killSignal: "SIGKILL"});
      assert.equal((await normal.extractFile({filename: "input.pdf", stagedPath: fifo})).code, "FILE_READ_INVALID_TYPE");
      writeStdout("PASS FIFO rejected without waiting for a writer");
    }
  } finally { await fs.rm(root, {recursive: true, force: true}); }
}
if (require.main === module) main().catch(error => {writeStderr(error.stack || error); process.exitCode = 1;});
