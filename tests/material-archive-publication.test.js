"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMaterialArchive } = require("../ingest/material/material-archive.js");
function fixture(fail = false) {
  const files = new Map(), renames = [], directories = new Set();
  let sequence = 0;
  const archive = createMaterialArchive({ rootDir: "/archive", createRevision: () => `revision-${++sequence}`, fileSystem: {
    mkdir: async (name, options) => {
      if (!options?.recursive && directories.has(name)) throw new Error("EEXIST");
      directories.add(name);
    },
    writeFile: async (name, value) => {
      if (fail && name.endsWith("cleaned.md")) throw new Error("disk full");
      files.set(name, value);
    },
    rename: async (from, to) => {
      assert(files.has(`${from}/cleaned.md`));
      assert(files.has(`${from}/public-pages/page-01.md`));
      renames.push({ from, to });
      for (const [name, value] of [...files]) if (name.startsWith(from + "/")) { files.set(to + name.slice(from.length), value); files.delete(name); }
    }, rm: async () => {}
  } });
  const input = { source: { id: "source", assets: [{ old: true }] }, companyName: "Acme",
    material: { text: "body ![x](a.png)", publicPages: [{ title: "Page", rawText: "evidence" }], assets: [{ path: "a.png", dataBase64: "eA==" }] }, cleanedText: "" };
  return { archive, input, files, renames };
}
test("archive publishes a complete distinct generation and retains previous generation", async () => {
  const f = fixture();
  const first = await f.archive.archiveMaterial(f.input);
  const firstBody = f.files.get(`${first}/uploaded.md`);
  assert.equal(f.input.source.archiveRevision, "revision-1");
  assert.match(f.input.source.assets[0].url, /source--revision-1/);
  f.input.material.text = "replacement body";
  const second = await f.archive.archiveMaterial(f.input);
  assert.notEqual(first, second);
  assert.equal(f.files.get(`${first}/uploaded.md`), firstBody);
  assert.equal(f.renames.length, 2);
  assert.equal(JSON.parse(f.files.get(`${second}/manifest.json`)).archiveRevision, "revision-2");
  assert.equal([...f.files.keys()].some(name => name.includes(".pending-")), false);
});
test("archive failure leaves existing source references unchanged and never publishes partial generation", async () => {
  const f = fixture(true), before = structuredClone(f.input.source);
  await assert.rejects(f.archive.archiveMaterial(f.input), /disk full/);
  assert.equal(f.renames.length, 0);
  assert.deepEqual(f.input.source, before);
  assert([...f.files.keys()].every(name => name.includes(".pending-")));
});
test("unconfirmed prepared receipt prevents rename and preserves old source references", async () => {
  const f = fixture(), before = structuredClone(f.input.source);
  await assert.rejects(f.archive.archiveMaterial({ ...f.input, beforePublish: async receipt => {
    assert.equal(receipt.version, 1);
    assert.match(receipt.source.archiveContentHash, /^[a-f0-9]{64}$/);
    assert(f.files.has(`${receipt.pendingPath}/manifest.json`));
    assert.equal(f.renames.length, 0);
    throw new Error("checkpoint unavailable");
  } }), /checkpoint unavailable/);
  assert.equal(f.renames.length, 0); assert.deepEqual(f.input.source, before);
});
