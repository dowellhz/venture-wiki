"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPdfOcrWorkerHost } = require("../ingest/material/pdf-ocr-worker-child.js");

test("OCR child initializes bundled languages and emits only recognition text", async () => {
  const messages = [];
  const host = createPdfOcrWorkerHost({ send: message => messages.push(message), createWorker: async (languages, mode, options) => {
    assert.deepEqual(languages, ["chi_sim", "eng"]); assert.equal(mode, 1);
    assert.equal(options.langPath, "/languages"); assert.equal(options.cacheMethod, "none");
    options.logger({ status: "loading" });
    return { recognize: async bytes => { assert.equal(bytes.toString(), "image"); return { data: { text: "body", hugeOtherField: [] } }; } };
  } });
  await host({ type: "initialize", langPath: "/languages" });
  await host({ type: "recognize", id: 4, image: Buffer.from("image") });
  assert.deepEqual(messages, [{ type: "progress", event: { status: "loading" } }, { type: "ready" }, { type: "result", id: 4, text: "body" }]);
  await host({ type: "initialize" }); assert.equal(messages.at(-1).type, "error");
});

test("OCR child reports initialization and recognition errors to its owner", async () => {
  const messages = [];
  const host = createPdfOcrWorkerHost({ send: message => messages.push(message), createWorker: async () => { throw new Error("bad data"); } });
  await host({ type: "initialize" }); assert.equal(messages[0].error, "bad data");
  await host({ type: "recognize" }); assert.equal(messages[1].type, "error");
});
