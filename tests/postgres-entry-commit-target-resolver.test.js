"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntryCommitTargetResolver,
  findMatchingPersonEntryForCommit
} = require("../storage/postgres/postgres-entry-commit-target-resolver.js");

test("entry commit target resolver leaves unrelated entry types unchanged", async () => {
  const resolver = createEntryCommitTargetResolver();
  const entry = { id: "industry_1", type: "行业", title: "AI" };
  assert.deepEqual(await resolver.resolveApprovedEntryCommitTarget({}, entry), {
    entry,
    merged: false
  });
});

test("person commit matching requires a shared structured company identity", async () => {
  const client = {
    query: async () => ({
      rows: [{
        data: {
          id: "person_existing",
          title: "张三",
          personProfile: { currentCompanies: ["示例公司"] }
        }
      }]
    })
  };
  const matched = await findMatchingPersonEntryForCommit(client, {
    id: "person_new",
    title: "张三",
    personProfile: { currentCompanies: ["示例公司"] }
  });
  assert.equal(matched.id, "person_existing");
  assert.equal(await findMatchingPersonEntryForCommit(client, { id: "person_new", title: "" }), null);
});
