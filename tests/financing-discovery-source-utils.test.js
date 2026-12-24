"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { buildFinancingQueries } = require("../radar-company/financing-discovery-source-utils.js");

test("financing discovery queries derive the year instead of hard-coding it", () => {
  const queries = buildFinancingQueries({ lookbackDays: 7, currentYear: 2031 });

  assert.equal(queries.some((query) => query.includes("2031 创业公司")), true);
  assert.equal(queries.some((query) => query.includes("2026 创业公司")), false);
});
