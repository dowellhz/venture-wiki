"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createContentObjectRetentionFileStore
} = require("../storage/content/content-object-retention-file-store.js");

test("content object quarantine publishes the readable copy before removing the live link", async () => {
  const calls = [];
  const fileSystem = {
    mkdir: async target => calls.push(["mkdir", target]),
    link: async (from, to) => calls.push(["link", from, to]),
    utimes: async (target, atime, mtime) => calls.push(["utimes", target, atime.getTime(), mtime.getTime()]),
    unlink: async target => calls.push(["unlink", target])
  };
  const store = createContentObjectRetentionFileStore({ dataDir: "/data", fileSystem });
  const result = await store.quarantineObject("objects/entries/e1/body", 1234);
  assert.equal(result.ok, true);
  assert.deepEqual(calls.map(call => call[0]), ["mkdir", "link", "utimes", "unlink"]);
  assert.match(calls[1][2], /objects\/\.retention-quarantine\/entries\/e1\/body$/);
  await assert.rejects(store.quarantineObject("objects/entries/../sources/e1/body", 1234), {
    code: "CONTENT_OBJECT_REF_INVALID"
  });
});

test("quarantine inventory reconstructs the canonical objects prefix", async () => {
  const directory = name => ({ name, isDirectory: () => true, isFile: () => false });
  const file = name => ({ name, isDirectory: () => false, isFile: () => true });
  const store = createContentObjectRetentionFileStore({ dataDir: "/data", fileSystem: {
    readdir: async target => {
      if (target.endsWith("/.retention-quarantine/entries")) return [directory("e1")];
      if (target.endsWith("/.retention-quarantine/entries/e1")) return [file("body")];
      if (target.endsWith("/.retention-quarantine/sources")) return [];
      throw Object.assign(new Error("missing"), { code: "ENOENT" });
    },
    stat: async () => ({ size: 12, mtimeMs: 34 })
  } });
  assert.deepEqual(await store.listQuarantinedObjects(), [{
    ref: "objects/entries/e1/body", bytes: 12, modifiedAtMs: 34
  }]);
});
