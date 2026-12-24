"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createImmutableTextContentStore } = require("../storage/content/immutable-text-content-store.js");
const { createEntryContentStore } = require("../entry/entry-content-store.js");

test("immutable content factory rejects unrecognized object roots", () => {
  for (const objectKind of [undefined, "../entries", "state", "/tmp"]) {
    assert.throws(() => createImmutableTextContentStore({ dataDir: "/virtual", objectKind }), /object kind/);
  }
});

test("entry content retains old bodies and rejects corrupt reuse with entry-specific errors", async () => {
  const files = new Map(); let serial = 0;
  const fileSystem = {
    mkdir: async () => {}, mkdtemp: async prefix => `${prefix}${++serial}`,
    writeFile: async (name, body) => files.set(name, Buffer.from(body)),
    link: async (from, to) => {
      if (files.has(to)) throw Object.assign(new Error("exists"), { code: "EEXIST" });
      files.set(to, files.get(from));
    },
    rm: async name => { for (const key of files.keys()) if (key.startsWith(`${name}/`)) files.delete(key); }
  };
  const store = createEntryContentStore({ dataDir: "/virtual", fileSystem, readBytes: async name => files.get(name) });
  const old = await store.writeContent("entry", "companyIntro.md", "old complete report");
  const next = await store.writeContent("entry", "companyIntro.md", "new complete report");
  assert.match(old.ref, /^objects\/entries\//);
  assert.notEqual(old.ref, next.ref);
  assert.equal(await store.readContent(old.ref), "old complete report");
  assert.equal(await store.readContent(next.ref), "new complete report");
  files.set(`/virtual/${next.ref}`, Buffer.from("corrupt"));
  await assert.rejects(store.readContent(next.ref), { code: "ENTRY_CONTENT_HASH_MISMATCH" });
  await assert.rejects(store.writeContent("entry", "companyIntro.md", "new complete report"), { code: "ENTRY_CONTENT_HASH_MISMATCH" });
  assert.equal(await store.readContent(old.ref), "old complete report");
  await assert.rejects(store.readContent("objects/sources/entry/body"), { code: "ENTRY_CONTENT_REF_INVALID" });
});

test("entry content remains readable while an orphan candidate is quarantined", async () => {
  const digest = createHash("sha256").update("body").digest("hex");
  const ref = `objects/entries/entry/body.sha256-${digest}`;
  const quarantined = `/virtual/objects/.retention-quarantine/entries/entry/body.sha256-${digest}`;
  const store = createEntryContentStore({
    dataDir: "/virtual",
    readBytes: async name => {
      if (name === `/virtual/${ref}`) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      if (name === quarantined) return Buffer.from("body");
      throw new Error(`unexpected path ${name}`);
    }
  });
  assert.equal(await store.readContent(ref), "body");
});
