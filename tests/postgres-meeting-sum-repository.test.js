"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresMeetingSumRepository
} = require("../storage/postgres/meeting-sum/postgres-meeting-sum-repository.js");

test("meeting-sum postgres repository stores an aggregate and immutable version", async () => {
  const calls = [];
  const repository = createPostgresMeetingSumRepository({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ version: 3 }] };
    }
  });
  const result = await repository.save({
    id: "sum-1",
    requestId: "req-1",
    companyName: "星河科技",
    status: "published",
    sourceDocument: { sha256: "hash" },
    sourceIds: ["s1"],
    quality: { passed: true }
  });

  assert.equal(result.ok, true);
  assert.equal(result.version, 3);
  assert.match(calls[0].sql, /wiki_meeting_sum_reports/);
  assert.match(calls[0].sql, /wiki_meeting_sum_report_versions/);
  assert.equal(calls[0].params[1], "req-1");
  assert.deepEqual(JSON.parse(calls[0].params[6]), ["s1"]);
});

test("meeting-sum postgres repository rejects incomplete reports before SQL", async () => {
  let called = false;
  const repository = createPostgresMeetingSumRepository({
    query: async () => {
      called = true;
      return { rows: [] };
    }
  });
  const result = await repository.save({ id: "sum-1" });

  assert.equal(result.ok, false);
  assert.equal(called, false);
});

test("meeting-sum postgres repository reads versions without mutating stored data", async () => {
  const repository = createPostgresMeetingSumRepository({
    query: async () => ({
      rows: [{
        version: 2,
        status: "published",
        data: { id: "sum-1", sourceIds: ["old"] },
        source_ids: ["s1"],
        quality: { passed: true },
        created_at: "2026-07-29T00:00:00.000Z"
      }]
    })
  });
  const versions = await repository.listVersions("sum-1");

  assert.equal(versions[0].version, 2);
  assert.deepEqual(versions[0].sourceIds, ["s1"]);
  assert.equal(versions[0].quality.passed, true);
});
