"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const { resolveResultHttpStatus, writeJsonResult } = require("../shared/result-http.js");

test("result http policy maps explicit status and stable error codes", () => {
  assert.equal(resolveResultHttpStatus(Result.ok()), 200);
  assert.equal(resolveResultHttpStatus(Result.fail("missing", { status: 404 })), 404);
  assert.equal(resolveResultHttpStatus(Result.fail("busy", { code: "unavailable" })), 503);
  assert.equal(resolveResultHttpStatus(Result.fail("missing dependency", { code: "dependency_unavailable" })), 503);
  assert.equal(resolveResultHttpStatus(Result.fail("unknown")), 500);
});

test("result http writer delegates one normalized status", async () => {
  let response = null;
  const result = Result.fail("bad input", { code: "invalid_argument" });
  await writeJsonResult({
    json: async (_res, payload, status) => { response = { payload, status }; },
    res: {},
    result
  });
  assert.equal(response.payload, result);
  assert.equal(response.status, 400);
});
