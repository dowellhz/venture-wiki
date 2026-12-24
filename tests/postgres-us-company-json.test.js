"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { stringifyJsonb } = require("../storage/postgres/us-company/postgres-us-company-json.js");
test("US company JSON serialization removes PostgreSQL-invalid null bytes and handles circular input", () => {
  const value = { text: "a\u0000b", list: ["c\u0000d"] };
  value.circular = value;
  assert.deepEqual(JSON.parse(stringifyJsonb(value)), { text: "ab", list: ["cd"], circular: null });
});
