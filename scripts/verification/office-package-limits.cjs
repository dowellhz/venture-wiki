"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const { executeChildProcess } = require("../../shared/child-process-executor.js");
const { createDocumentExtractionService } = require("../../ingest/material/document-extraction-service.js");
const { writeStdout, writeStderr } = require("../../shared/cli-output.js");
const fixtureGenerator = `import sys, zipfile, pathlib, struct
root=pathlib.Path(sys.argv[1])
with zipfile.ZipFile(root/'fixture.docx', 'w', zipfile.ZIP_DEFLATED) as z:
 z.writestr('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Office fixture body retained.</w:t></w:r></w:p></w:body></w:document>')
with zipfile.ZipFile(root/'fixture.pptx', 'w', zipfile.ZIP_DEFLATED) as z:
 z.writestr('ppt/slides/slide1.xml', '<p:sld><a:p><a:r><a:t>Office fixture body retained.</a:t></a:r></a:p></p:sld>')
with zipfile.ZipFile(root/'forged.docx', 'w', zipfile.ZIP_DEFLATED) as z:
 z.writestr('word/document.xml', 'A' * 1048576)
b=bytearray((root/'forged.docx').read_bytes())
e=len(b)-22
central=struct.unpack_from('<I', b, e+16)[0]
struct.pack_into('<I', b, central+24, 1)
struct.pack_into('<I', b, 22, 1)
(root/'forged.docx').write_bytes(b)
`;
async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "office-package-limits-"));
  try {
    await executeChildProcess("python3", ["-c", fixtureGenerator, root], { timeout: 10000, killSignal: "SIGKILL" });
    const dependencies = { pythonPath: "unused", doclingLoader: { load: async () => ({ ok: false, error: "Docling disabled in fixture" }) } };
    const normal = createDocumentExtractionService(dependencies);
    const limited = createDocumentExtractionService({ ...dependencies, officePackageLimits: { inputBytes: 1024 * 1024, entries: 8, entryBytes: 8, totalBytes: 16 } });
    for (const filename of ["fixture.docx", "fixture.pptx"]) {
      const payload = { filename, stagedPath: path.join(root, filename) };
      const original = await fs.readFile(payload.stagedPath);
      const result = await normal.extractFile(payload);
      assert.equal(result.ok, true, result.error); assert.match(result.markdown, /Office fixture body retained/);
      const rejected = await limited.extractFile(payload);
      assert.equal(rejected.code, "OFFICE_PACKAGE_LIMIT_EXCEEDED");
      assert.deepEqual(await fs.readFile(payload.stagedPath), original);
      writeStdout(`PASS ${filename}: real ZIP fallback succeeds; configured rejection preserves original`);
    }
    const forged = await normal.extractFile({filename: "forged.docx", stagedPath: path.join(root, "forged.docx")});
    assert.equal(forged.code, "OFFICE_PACKAGE_LIMIT_EXCEEDED");
    writeStdout("PASS forged size: actual inflation bounded through document entry");
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
if (require.main === module) main().catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
