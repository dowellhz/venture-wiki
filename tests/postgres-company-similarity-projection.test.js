"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresEntryReadStore } = require("../storage/postgres/postgres-entry-read-access.js");
const { createPostgresUsCompanyRecordStore } = require("../storage/postgres/us-company/postgres-us-company-record-store.js");
const { companyRankingSql, overseasRankingSql } = require("../storage/postgres/postgres-company-similarity-projection.js");

test("company ranking opts in to a narrow projection without changing quality audit reads", async () => {
  const queries = [];
  const store = createPostgresEntryReadStore({ query: async sql => {
    queries.push(sql);
    return { rows: [{ data: { id: "cn", type: "公司" },
      directory_categories: [{ level1: "A", level2: "B" }] }] };
  } });
  const [row] = await store.readCompanySimilarityEntries({ similarityOnly: true });
  await store.readCompanySimilarityEntries();
  assert.equal(row.sections.投资领域, "A / B");
  assert.equal(queries[0], companyRankingSql);
  assert.match(queries[0], /entry.status = '已发布'/);
  assert.match(queries[0], /竞争对手/);
  assert.match(queries[1], /SELECT entry.data,/);
});

test("overseas ranking preserves mapping, separate matching and full reads", async () => {
  const queries = [];
  const store = createPostgresUsCompanyRecordStore({ query: async sql => {
    queries.push(sql);
    return { rows: [{ id: "a", title: "Alpha" }, { id: "b", title: "Alpha", data: { sections: {} } }] };
  } });
  const rows = await store.readUsCompanyRecords({ similarityOnly: true });
  await store.readUsCompanyRecords({ matchingOnly: true });
  await store.readUsCompanyRecords();
  assert.deepEqual(rows.map(row => row.id), ["b"]);
  assert.equal(queries[0], overseasRankingSql);
  assert.match(queries[0], /sourceUrl/);
  assert.match(queries[0], /fieldConfidence/);
  assert.doesNotMatch(queries[0], /originalExcerpt|parsedText/);
  assert.match(queries[1], /sourceExcerpts/);
  assert.match(queries[2], /created_at, data/);
});
