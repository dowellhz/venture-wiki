"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createLocalModelRevisionReader } = require("../rag/local-model-revision.js");
function fixture(options = {}) {
  let content = "weights-v1", stamp = 1n, reads = 0;
  const filesystem = { realpath: async p => p, readdir: async () => ["weights"],
    stat: async p => ({ isDirectory: () => p === "/model", isFile: () => p !== "/model",
      dev: 1n, ino: 2n, size: BigInt(content.length), mtimeNs: 1n, ctimeNs: stamp }) };
  const streamFile = async function* () { reads++; yield Buffer.from(content); };
  const read = createLocalModelRevisionReader({ filesystem, streamFile, ...options });
  return { read, filesystem, change: () => { content = "weights-v2"; stamp++; }, reads: () => reads };
}
test("model content at the same path invalidates revision even with unchanged size and mtime", async () => {
  const f = fixture();
  const first = await f.read(["/model"]);
  assert.equal(await f.read(["/model"]), first);
  assert.equal(f.reads(), 1);
  f.change();
  assert.notEqual(await f.read(["/model"]), first);
  assert.equal(f.reads(), 2);
});
test("revision rejects changes during inspection and respects file count and cancellation", async () => {
  const f = fixture();
  let stats = 0;
  const stat = f.filesystem.stat;
  f.filesystem.stat = async p => { if (++stats === 3) f.change(); return stat(p); };
  await assert.rejects(f.read(["/model"]), /changed during/);
  await assert.rejects(fixture({ maxFiles: 0 }).read(["/model"]), /budget/);
  const controller = new AbortController(); controller.abort(new Error("cancelled"));
  await assert.rejects(fixture().read(["/model"], { signal: controller.signal }), /cancelled/);
});
test("revision includes runner content and rejects missing paths", async () => {
  const f = fixture();
  assert.notEqual(await f.read(["/model"]), await f.read(["/model", "/runner"]));
  f.filesystem.realpath = async () => { throw new Error("missing file"); };
  await assert.rejects(f.read(["/model"]), /missing file/);
});

test("model path detection distinguishes absent remote names from relative files and read errors", async () => {
  const f = fixture();
  let code;
  f.filesystem.lstat = async () => { if (code) throw Object.assign(new Error(code), { code }); return {}; };
  assert.ok((await f.read.resolveModelPath("models/reranker")).endsWith("/models/reranker"));
  code = "ENOENT";
  assert.equal(await f.read.resolveModelPath("org/remote"), null);
  assert.equal(await f.read.resolveModelPath("/missing/local"), "/missing/local");
  code = "EACCES";
  await assert.rejects(f.read.resolveModelPath("models/reranker"), { code: "EACCES" });
});
