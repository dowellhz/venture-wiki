const test = require("node:test");
const assert = require("node:assert/strict");
const { buildQaLocalSearchQueries } = require("../qa/local-search-query.js");

test("QA local search queries extract company subject from long questions", () => {
  const financingQueries = buildQaLocalSearchQueries("星辰天合的融资情况如何？");
  assert.equal(financingQueries[0], "星辰天合");
  assert.ok(financingQueries.includes("星辰天合的融资情况如何？"));

  const customerQueries = buildQaLocalSearchQueries("请问介绍公司有哪些客户");
  assert.equal(customerQueries[0], "介绍公司");
  assert.ok(customerQueries.includes("请问介绍公司有哪些客户"));
});

test("QA local search queries prefer direct lookup and dedupe candidates", () => {
  const queries = buildQaLocalSearchQueries("星辰天合详细介绍", { directLookup: "星辰天合" });
  assert.equal(queries[0], "星辰天合");
  assert.equal(new Set(queries).size, queries.length);
  assert.ok(queries.includes("星辰天合详细介绍"));
});
