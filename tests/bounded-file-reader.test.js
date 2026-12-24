"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readBoundedFile } = require("../shared/bounded-file-reader.js");
test("bounded reads allocate by actual size and close after success, rejection or cancellation", async () => {
  let closes = 0;
  const buffer = await readBoundedFile("/fixture", 64 * 1024 * 1024, { openFile: async () => ({
    stat: async () => ({ isFile: () => true, size: 3 }),
    read: async (bytes, offset) => { assert.equal(bytes.length, 4); if (offset) return {bytesRead: 0}; bytes.write("abc"); return {bytesRead: 3}; },
    close: async () => { closes++; }
  }) });
  assert.equal(buffer.toString(), "abc"); assert.equal(closes, 1);
  const controller = new AbortController();
  await assert.rejects(readBoundedFile("/fixture", 3, { signal: controller.signal, openFile: async () => ({
    stat: async () => ({ isFile: () => true, size: 3 }),
    read: async () => { controller.abort(); return {bytesRead: 0}; }, close: async () => { closes++; }
  }) }), {name: "AbortError"});
  assert.equal(closes, 2);
});
test("bounded reads reject oversized and non-file inputs before reading", async () => {
  for (const stat of [{ isFile: () => true, size: 4 }, { isFile: () => false, size: 0 }]) {
    let closed = false;
    await assert.rejects(readBoundedFile("/fixture", 3, { openFile: async () => ({stat: async () => stat,
      read: async () => assert.fail("must not read"), close: async () => { closed = true; }
    }) })); assert.equal(closed, true);
  }
});
test("bounded reads reject growth within the configured cap rather than returning a partial file", async () => {
  await assert.rejects(readBoundedFile("/fixture", 100, {openFile: async () => ({
    stat: async () => ({isFile: () => true, size: 2}), read: async () => ({bytesRead: 3}), close: async () => {}
  })}), {code: "FILE_READ_CHANGED"});
});
