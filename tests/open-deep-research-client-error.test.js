"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseJsonResponse } = require("../ai/open-deep-research/client-error.js");

test("open deep research JSON parser decodes valid UTF-8 bytes strictly", async () => {
  const payload = { final_report: "通过订书肽来实现 🧬" };
  const response = byteResponse(Buffer.from(JSON.stringify(payload), "utf8"));

  assert.deepEqual(await parseJsonResponse(response), payload);
});

test("open deep research JSON parser rejects invalid UTF-8 instead of inserting replacement characters", async () => {
  const response = byteResponse(Buffer.from([0x7B, 0x22, 0x78, 0x22, 0x3A, 0x22, 0xE5, 0x22, 0x7D]));

  await assert.rejects(
    parseJsonResponse(response),
    (error) => error.code === "OPEN_DEEP_RESEARCH_INVALID_UTF8"
      && /无效 UTF-8/u.test(error.message)
  );
});

function byteResponse(buffer) {
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => buffer
  };
}
