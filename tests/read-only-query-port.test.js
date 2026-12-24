"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createReadOnlyQueryPort,
  isSingleSelectStatement
} = require("../storage/data-access/read-only-query-port.js");

test("audit query port delegates one SELECT with parameters", async () => {
  const calls = [];
  const port = createReadOnlyQueryPort({ query: async (...args) => calls.push(args) });
  await port.query("SELECT * FROM wiki_jobs WHERE id = $1;", ["job-1"]);
  assert.deepEqual(calls, [["SELECT * FROM wiki_jobs WHERE id = $1;", ["job-1"]]]);
  assert.equal(Object.isFrozen(port), true);
});

test("audit query port fails closed for writes and multiple statements", async () => {
  const port = createReadOnlyQueryPort({ query: async () => ({ rows: [] }) });
  await assert.rejects(port.query("UPDATE wiki_jobs SET status = 'done'"), /read-only SELECT/);
  await assert.rejects(port.query("SELECT 1; DELETE FROM wiki_jobs"), /read-only SELECT/);
  assert.equal(isSingleSelectStatement("SELECT COUNT(*) FROM wiki_jobs"), true);
  assert.equal(isSingleSelectStatement("WITH rows AS (SELECT 1) SELECT * FROM rows"), false);
});
