"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresCompanyTaxonomyAuditStore
} = require("../storage/postgres/taxonomy/postgres-company-taxonomy-audit-store.js");

test("company taxonomy audit store reads only company entries and configured taxonomy", async () => {
  const calls = [];
  const store = createPostgresCompanyTaxonomyAuditStore({
    query: async (sql) => {
      calls.push(sql);
      if (sql.includes("wiki_entries")) return { rows: [{ data: { id: "company_1", type: "公司" } }] };
      return { rows: [{ taxonomy: [{ level1: "金融科技", level2: ["支付"] }] }] };
    }
  });

  const input = await store.readAuditInput();
  assert.deepEqual(input.entries, [{ id: "company_1", type: "公司", entryRevision: 0 }]);
  assert.equal(input.taxonomy[0].level2[0], "支付");
  assert.match(calls[0], /WHERE entry_type = '公司'/);
  assert.match(calls[1], /wiki_company_directory_taxonomy/);
});
