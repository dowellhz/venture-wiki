"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createLocalModelRevisionReader } = require("../../rag/local-model-revision.js");
const { writeStdout, writeStderr } = require("../../shared/cli-output.js");
async function run() {
  const root = await fs.mkdtemp(path.join(process.cwd(), "wiki-model-revision-"));
  try {
    const model = path.join(root, "model"), runner = path.join(root, "runner.py");
    await fs.mkdir(model);
    const weights = path.join(model, "weights.bin");
    await fs.writeFile(weights, "weights-v1");
    await fs.writeFile(runner, "runner-v1");
    const read = createLocalModelRevisionReader(), roots = [model, runner];
    const relativeModel = path.relative(process.cwd(), model);
    assert.ok(!relativeModel.startsWith("."));
    assert.equal(await read.resolveModelPath(relativeModel), model);
    assert.equal(await read.resolveModelPath(`${relativeModel}/missing`), null);
    const first = await read(roots);
    assert.equal(await read(roots), first);
    assert.equal(await createLocalModelRevisionReader()(roots), first);
    const file = await fs.open(weights, "r+");
    try {
      const original = await file.stat();
      await file.writeFile("weights-v2");
      await file.utimes(original.atime, original.mtime);
    } finally { await file.close(); }
    const second = await read(roots);
    assert.notEqual(second, first);
    assert.equal(await createLocalModelRevisionReader()(roots), second);
    await fs.writeFile(runner, "runner-v2");
    assert.notEqual(await read(roots), second);
    await fs.unlink(weights);
    await assert.rejects(read([weights, runner]), /ENOENT/);
    writeStdout("PASS actual local model and runner content revisions survive reader recreation and detect same-path, same-size, restored-mtime updates");
    writeStdout("PASS an existing relative model directory without dot prefix resolves to its absolute content root");
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
if (require.main === module) run().catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
module.exports = { run };
