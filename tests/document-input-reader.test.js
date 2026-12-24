"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDocumentInputReader } = require("../ingest/material/document-input-reader.js");
test("document input rejects oversized base64 before decoding or reading a fallback file", async () => {
  const read = createDocumentInputReader({maxBytes: 2, decodeBase64: () => assert.fail("must not allocate decoded bytes"), readBytes: () => assert.fail("must not read file")});
  assert.equal((await read({dataBase64: Buffer.from("abc").toString("base64"), stagedPath: "/file"})).code, "DOCUMENT_INPUT_TOO_LARGE");
  assert.equal((await read({dataBase64: " ".repeat(1025)})).code, "DOCUMENT_INPUT_TOO_LARGE");
});
test("document input accepts bounded whitespace and padding and forwards the file cap", async () => {
  const controller = new AbortController();
  const read = createDocumentInputReader({maxBytes: 2, readBytes: async (file, max, options) => {
    assert.equal(file, "/file"); assert.equal(max, 2); assert.equal(options.signal, controller.signal); return Buffer.from("xy");
  }});
  assert.equal((await read({dataBase64: " YQ==\n"})).buffer.toString(), "a");
  assert.equal((await read({stagedPath: "/file", signal: controller.signal})).buffer.toString(), "xy");
});
test("document input distinguishes missing sources, growth and oversize and propagates cancellation", async () => {
  for (const [code, expected] of [["ENOENT", "ENOENT"], ["FILE_READ_CHANGED", "FILE_READ_CHANGED"], ["FILE_READ_LIMIT_EXCEEDED", "DOCUMENT_INPUT_TOO_LARGE"]]) {
    const read = createDocumentInputReader({maxBytes: 2, readBytes: async () => {throw Object.assign(new Error("read failed"), {code});}});
    const result = await read({stagedPath: "/file"}); assert.equal(result.code, expected); assert.equal(result.retryable, code === "FILE_READ_CHANGED");
  }
  const controller = new AbortController(); controller.abort();
  await assert.rejects(createDocumentInputReader()({signal: controller.signal}), {name: "AbortError"});
});
