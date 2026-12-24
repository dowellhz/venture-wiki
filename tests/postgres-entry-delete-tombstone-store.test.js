"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  rejectAutomaticRadarPublicationForDeletedIdentityWithClient
} = require("../storage/postgres/entry/postgres-entry-delete-tombstone-store.js");

function clientFixture({ payload = { origin: "financing_radar" } } = {}) {
  const deletions = [];
  const client = { query: async (sql, params = []) => {
    if (sql.startsWith("SELECT job_type")) return { rows: [{ job_type: "ingest-materials", payload }] };
    if (sql.startsWith("DELETE FROM wiki_entry_delete_tombstones")) {
      deletions.push(params[0]);
      return { rowCount: 1, rows: [] };
    }
    if (sql.includes("FROM wiki_entry_delete_tombstones")) return { rows: [{
      entry_id: "deleted-company",
      entry_identity: {
        id: "deleted-company", title: "星河科技有限公司", type: "公司", status: "已发布",
        companyAliases: ["星河科技"], aliases: []
      }
    }] };
    return { rows: [] };
  } };
  return { client, deletions };
}

test("late automatic radar publication is rejected by a matching deleted company identity", async () => {
  const { client } = clientFixture();
  const result = await rejectAutomaticRadarPublicationForDeletedIdentityWithClient(client, {
    executionLease: { jobId: "radar-job", leaseId: "owner" },
    entry: { id: "new-generated-id", title: "星河科技", type: "公司", status: "已发布" }
  });
  assert.equal(result.code, "RADAR_PUBLICATION_DELETED_IDENTITY");
  assert.equal(result.retryable, false);
  assert.deepEqual(result.deletedEntryIds, ["deleted-company"]);
});

test("ordinary publication is not blocked by radar deletion identity policy", async () => {
  const { client } = clientFixture({ payload: { origin: "manual_upload" } });
  const result = await rejectAutomaticRadarPublicationForDeletedIdentityWithClient(client, {
    executionLease: { jobId: "ordinary-job", leaseId: "owner" },
    entry: { id: "new-generated-id", title: "星河科技", type: "公司", status: "已发布" }
  });
  assert.equal(result.ok, true);
  assert.equal(result.deletedIdentityChecked, false);
});
