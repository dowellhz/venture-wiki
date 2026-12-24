"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { writeEntryVersionWithClient } = require("../storage/postgres/postgres-entry-version-writer.js");

test("transactional version writer retains full source snapshot and diffs the prior version", async () => {
  const entry = { id: "entry-1", title: "公司", type: "公司", companyIntro: "本次完整正文", sourceIds: ["source-1"], sections: { 风险与问题: "来源记录的风险" } };
  const original = structuredClone(entry), writes = [];
  const client = { query: async (sql, params) => {
    if (sql.startsWith("SELECT")) return { rows: [{ version_no: 3, snapshot: { ...entry, companyIntro: "原始正文" } }] };
    writes.push({ sql, params }); return { rowCount: 1 };
  } };
  const result = await writeEntryVersionWithClient(client, { entry, actor: "reviewer", source: "radar_draft_publish", reason: "发布" });
  assert.equal(result.versionNo, 4);
  assert.equal(result.entryId, entry.id);
  assert.ok(result.diff.changedFields.includes("companyIntro"));
  assert.equal(writes.length, 1);
  const snapshot = JSON.parse(writes[0].params[3]);
  assert.equal(snapshot.companyIntro, original.companyIntro);
  assert.deepEqual(snapshot.sourceIds, original.sourceIds);
  assert.equal(JSON.parse(writes[0].params[4]).previousVersionNo, 3);
  assert.deepEqual(entry, original);
});

test("transactional version writer propagates insert uncertainty to its transaction owner", async () => {
  const failure = new Error("insert acknowledgement lost");
  const client = { query: async sql => {
    if (sql.startsWith("SELECT")) return { rows: [] };
    throw failure;
  } };
  await assert.rejects(writeEntryVersionWithClient(client, { entry: { id: "entry-1" } }), error => error === failure);
});
