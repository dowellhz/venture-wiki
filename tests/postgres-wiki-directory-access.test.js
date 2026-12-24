"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPostgresWikiDirectoryAccess
} = require("../storage/postgres/postgres-wiki-directory-access.js");

test("postgres directory taxonomy public reader uses the injected query by default", async () => {
  const calls = [];
  const taxonomy = [{ level1: "AI 与智能化", level2: ["大模型"] }];
  const directory = createPostgresWikiDirectoryAccess({
    query: async (sql) => {
      calls.push(sql);
      return { rows: [{ taxonomy }] };
    },
    investmentFieldTaxonomy: []
  });

  const result = await directory.readDirectoryTaxonomy();

  assert.deepEqual(result, taxonomy);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /wiki_company_directory_taxonomy/);
});

test("postgres directory taxonomy reader keeps explicit transaction clients", async () => {
  const calls = [];
  const directory = createPostgresWikiDirectoryAccess({
    query: async () => {
      throw new Error("default query must not be used");
    },
    investmentFieldTaxonomy: []
  });
  const transactionClient = {
    query: async (sql) => {
      calls.push(sql);
      return { rows: [{ taxonomy: [{ level1: "先进制造", level2: ["机器人"] }] }] };
    }
  };

  const result = await directory.readDirectoryTaxonomy(transactionClient);

  assert.equal(result[0].level1, "先进制造");
  assert.equal(calls.length, 1);
});

test("postgres directory taxonomy command atomically writes config, rebuilds projection, and audits", async () => {
  const current = [{ level1: "AI 与智能化", level2: ["大模型"] }];
  const next = [{ level1: "AI 与智能化", level2: ["大模型", "智能体"] }];
  const calls = [];
  const client = {
    query: async (sql) => {
      calls.push(sql.trim());
      if (/SELECT taxonomy/.test(sql)) return { rows: [{ taxonomy: current }] };
      if (/SELECT data FROM wiki_entries/.test(sql)) return { rows: [] };
      return { rows: [] };
    }
  };
  const directory = createPostgresWikiDirectoryAccess({
    query: client.query,
    withClient: async (fn) => fn(client),
    investmentFieldTaxonomy: [],
    stableHash: (value) => JSON.stringify(value),
    recordAuditEventWithClient: async (tx, event) => {
      assert.equal(tx, client);
      assert.equal(event.type, "company.taxonomy.updated");
      calls.push("WRITE_AUDIT");
    }
  });

  const result = await directory.commitCompanyDirectoryTaxonomy({
    taxonomy: next,
    expectedTaxonomy: current,
    auditEvent: { id: "audit_taxonomy_1", type: "company.taxonomy.updated" }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.taxonomy, next);
  assert.equal(calls[0], "BEGIN");
  assert.match(calls[1], /pg_advisory_xact_lock/);
  assert.match(calls[2], /SELECT taxonomy[^]*wiki_company_directory_taxonomy/);
  assert.match(calls[3], /INSERT INTO wiki_company_directory_taxonomy/);
  assert.equal(calls[4], "SELECT data FROM wiki_entries ORDER BY title, id");
  assert.equal(calls[5], "WRITE_AUDIT");
  assert.equal(calls[6], "COMMIT");
});

test("postgres directory taxonomy command rejects a stale expected taxonomy before writing", async () => {
  let writes = 0;
  const client = {
    query: async (sql) => {
      if (/INSERT INTO wiki_company_directory_taxonomy/.test(sql)) writes += 1;
      if (/SELECT taxonomy/.test(sql)) {
        return { rows: [{ taxonomy: [{ level1: "当前分类", level2: ["当前"] }] }] };
      }
      return { rows: [] };
    }
  };
  const directory = createPostgresWikiDirectoryAccess({
    query: client.query,
    withClient: async (fn) => fn(client),
    investmentFieldTaxonomy: [],
    stableHash: (value) => JSON.stringify(value)
  });

  const result = await directory.commitCompanyDirectoryTaxonomy({
    taxonomy: [{ level1: "新分类", level2: ["新值"] }],
    expectedTaxonomy: [{ level1: "旧分类", level2: ["旧值"] }]
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "taxonomy_revision_conflict");
  assert.equal(writes, 0);
});
