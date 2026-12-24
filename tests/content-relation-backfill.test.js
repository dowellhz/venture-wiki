"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  parseArgs,
  runBackfill
} = require("../scripts/backfill-content-relations.js");

test("content relation backfill defaults to dry run", () => {
  assert.deepEqual(parseArgs([]), {
    execute: false,
    limit: 500,
    offset: 0,
    entryType: "",
    expectedCommit: ""
  });
  assert.deepEqual(parseArgs([
    "--execute", "--limit", "25", "--offset", "10", "--entry-type", "公司", "--expected-commit", "a".repeat(40)
  ]), {
    execute: true,
    limit: 25,
    offset: 10,
    entryType: "公司",
    expectedCommit: "a".repeat(40)
  });
});

test("content relation backfill lists entries without queueing in dry run", async () => {
  let queued = 0;
  const result = await runBackfill({
    service: {
      listEntryIds: async () => ["entry_1", "entry_2"],
      enqueueEntry: async () => {
        queued += 1;
        return { ok: true };
      }
    },
    options: { execute: false, limit: 2, offset: 0 },
    output: () => {}
  });

  assert.equal(result.dryRun, true);
  assert.equal(queued, 0);
});

test("content relation backfill queues selected entries when executed", async () => {
  const queued = [];
  const result = await runBackfill({
    service: {
      listEntryIds: async () => ["entry_1", "entry_2"],
      enqueueEntry: async (entryId) => {
        queued.push(entryId);
        return { ok: true };
      }
    },
    options: { execute: true, limit: 2, offset: 0 },
    output: () => {}
  });

  assert.equal(result.queued, 2);
  assert.deepEqual(queued, ["entry_1", "entry_2"]);
});

test("content relation backfill dry run summarizes projector output", async () => {
  let listOptions = null;
  const result = await runBackfill({
    service: {
      listEntryIds: async (options) => {
        listOptions = options;
        return ["company_1", "company_2"];
      },
      previewEntry: async (entryId) => ({
        ok: true,
        projectors: [{
          projectorKey: "company_industry_v1",
          nodes: entryId === "company_1" ? 3 : 1,
          assertions: entryId === "company_1" ? 2 : 0,
          evidence: entryId === "company_1" ? 2 : 0
        }]
      })
    },
    options: { execute: false, limit: 2, offset: 0, entryType: "公司" },
    output: () => {}
  });

  assert.deepEqual(listOptions, { limit: 2, offset: 0, entryType: "公司" });
  assert.equal(result.preview.projectors.company_industry_v1.assertions, 2);
  assert.deepEqual(result.preview.emptyEntries, ["company_2"]);
});
