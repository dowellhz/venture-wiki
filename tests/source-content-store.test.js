"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createSourceContentStore } = require("../storage/source/source-content-store.js");

function fixture(options = {}) {
  const files = new Map();
  const removed = [];
  let serial = 0;
  const fs = {
    mkdir: async () => {},
    mkdtemp: async prefix => `${prefix}${++serial}`,
    writeFile: async (name, text, settings) => {
      assert.equal(settings.flag, "wx");
      assert.equal(settings.flush, true);
      files.set(name, Buffer.from(text));
    },
    link: async (from, to) => {
      if (files.has(to)) throw Object.assign(new Error("exists"), { code: "EEXIST" });
      files.set(to, files.get(from));
    },
    rm: async name => {
      removed.push(name);
      for (const key of files.keys()) if (key.startsWith(`${name}/`)) files.delete(key);
    }
  };
  const readBytes = async (name, limit) => {
    const bytes = files.get(name);
    if (!bytes) throw Object.assign(new Error("missing"), { code: "ENOENT" });
    if (bytes.length > limit) throw Object.assign(new Error("large"), { code: "FILE_READ_LIMIT_EXCEEDED" });
    return bytes;
  };
  return { files, removed, fs, store: createSourceContentStore({ dataDir: "/virtual/data", fileSystem: fs, readBytes, ...options }) };
}

test("changed source text publishes a new immutable ref and retains the old bytes", async () => {
  const { store } = fixture();
  const first = await store.writeContent("source", "parsedText.txt", "第一版");
  const second = await store.writeContent("source", "parsedText.txt", "第二版");
  assert.notEqual(first.ref, second.ref);
  assert.equal(first.bytes, Buffer.byteLength("第一版"));
  assert.equal(await store.readContent(first.ref), "第一版");
  assert.equal(await store.readContent(second.ref), "第二版");
});

test("concurrent identical publications reuse verified bytes and clean temporary files", async () => {
  const { store, files, removed } = fixture();
  const refs = await Promise.all(Array.from({ length: 8 }, () => store.writeContent("source", "page/raw.txt", "same")));
  assert.equal(new Set(refs.map(item => item.ref)).size, 1);
  assert.equal(files.size, 1);
  assert.equal(removed.length, 8);
});

test("corrupt existing objects cannot be silently reused or overwritten", async () => {
  const { store, files } = fixture();
  const original = await store.writeContent("source", "parsedText.txt", "original");
  const file = path.join("/virtual/data", original.ref);
  files.set(file, Buffer.from("corrupt"));
  await assert.rejects(store.readContent(original.ref), { code: "SOURCE_CONTENT_HASH_MISMATCH" });
  await assert.rejects(store.writeContent("source", "parsedText.txt", "original"), { code: "SOURCE_CONTENT_HASH_MISMATCH" });
  assert.equal(files.get(file).toString(), "corrupt");
  assert.equal(files.size, 1);
});

test("publication failure advertises no ref and removes temporary bytes", async () => {
  const { store, fs, files, removed } = fixture();
  fs.link = async () => { throw Object.assign(new Error("disk failed"), { code: "EIO" }); };
  await assert.rejects(store.writeContent("source", "parsedText.txt", "body"), { code: "EIO" });
  assert.equal(files.size, 0);
  assert.equal(removed.length, 1);
});

test("byte limits fail before writes and legacy object references remain readable", async () => {
  const { store, files, removed } = fixture({ maxContentBytes: 4 });
  await assert.rejects(store.writeContent("source", "text", "中文"), { code: "SOURCE_CONTENT_TOO_LARGE" });
  assert.equal(removed.length, 0);
  files.set("/virtual/data/objects/sources/source/parsedText.txt", Buffer.from("old"));
  assert.equal(await store.readContent("objects/sources/source/parsedText.txt"), "old");
  await assert.rejects(store.readContent("state.json"), { code: "SOURCE_CONTENT_REF_INVALID" });
});

test("dot source IDs cannot place a new object outside its source directory", async () => {
  const { store } = fixture();
  const result = await store.writeContent("..", "../text", "body");
  assert.match(result.ref, /^objects\/sources\/unknown-source\/text\.sha256-/);
});
