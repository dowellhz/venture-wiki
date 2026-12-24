"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createSourceRetentionScanCursorStore } = require("../radar-company/source-retention-scan-cursor-store.js");

function fixture(initial) {
  const files = new Map(initial ? [["/data/cursor.json", Buffer.from(initial)]] : []);
  const fs = {
    mkdir: async () => {},
    writeFile: async (name, value) => files.set(name, Buffer.from(value)),
    rename: async (source, target) => { files.set(target, files.get(source)); files.delete(source); },
    unlink: async name => { if (!files.delete(name)) throw Object.assign(new Error("missing"), { code: "ENOENT" }); }
  };
  const store = createSourceRetentionScanCursorStore({ cursorPath: "/data/cursor.json", fileSystem: fs,
    readBytes: async name => {
      if (!files.has(name)) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return files.get(name);
    }, now: () => Date.parse("2026-09-30T00:00:00.000Z"), newId: () => "attempt" });
  return { store, files };
}

test("source retention scan cursor starts at zero and commits atomically", async () => {
  const f = fixture();
  assert.deepEqual(await f.store.read(), { version: 1, offset: 0, cycles: 0 });
  await f.store.commit({ offset: 200, cycles: 3 });
  assert.deepEqual(await f.store.read(), { version: 1, offset: 200, cycles: 3, updatedAt: "2026-09-30T00:00:00.000Z" });
  assert.deepEqual([...f.files.keys()], ["/data/cursor.json"]);
});

test("source retention scan cursor rejects corrupt or unbounded state", async () => {
  await assert.rejects(fixture("{}").store.read(), /游标无效/);
  const f = fixture();
  await assert.rejects(f.store.commit({ offset: -1, cycles: 0 }), /提交参数无效/);
});
