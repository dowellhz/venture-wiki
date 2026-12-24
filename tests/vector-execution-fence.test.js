"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresVectorDocumentRepository } = require("../storage/postgres/postgres-vector-document-repository.js");
const { createMaterialVectorIndexer } = require("../ingest/material/material-vector-indexer.js");

for (const operation of ["write", "cleanup"]) {
  for (const lostAt of [1, 2, 3]) {
    test(`${operation} rolls back when ownership is lost at check ${lostAt}`, async () => {
      const calls = [];
      let checks = 0, releases = 0;
      const lease = { jobId: "job", leaseId: "lease" };
      const client = {
        query: async (sql, params) => {
          calls.push(sql);
          if (sql.includes("WITH execution_owner")) {
            assert.deepEqual(params, [lease.jobId, lease.leaseId]);
            return { rows: ++checks === lostAt ? [] : [{ id: "job" }] };
          }
          if (sql.includes("SELECT id FROM wiki_documents")) return { rows: [{ id: "old" }] };
          return { rows: [], rowCount: 1 };
        },
        release: () => { releases++; }
      };
      const repo = createPostgresVectorDocumentRepository({
        getPool: async () => ({ connect: async () => client }), ensureSchema: async () => true
      });
      const result = operation === "write"
        ? await repo.reconcileDocument({ document: { id: "doc", sourceId: "source" }, chunks: [], executionLease: lease })
        : await repo.deleteUnlistedDocumentsBySourceId("source", [], { executionLease: lease });
      assert.equal(result.ok, false);
      assert.equal(result.code, "JOB_EXECUTION_LEASE_LOST");
      assert.equal(checks, lostAt);
      assert.equal(calls.at(-1), "ROLLBACK");
      assert.equal(calls.includes("COMMIT"), false);
      assert.equal(releases, 1);
      const mutated = calls.some(sql => /^(INSERT|DELETE)/.test(sql.trim()));
      assert.equal(mutated, lostAt === 3);
    });
  }
}

for (const failureAt of ["write", "cleanup"]) {
  test(`material index propagates ${failureAt} rejection without reporting success`, async () => {
    const lease = { jobId: "job", leaseId: "lease" };
    const failure = { ok: false, code: "JOB_EXECUTION_LEASE_LOST", error: "lost" };
    let cleanups = 0, audits = 0;
    const indexer = createMaterialVectorIndexer({
      vectorStore: {
        isEnabled: () => true,
        reconcileDocument: async input => {
          assert.equal(input.executionLease, lease);
          return failureAt === "write" ? failure : { ok: true };
        },
        deleteUnlistedDocumentsBySourceId: async (_id, _retained, options) => {
          cleanups++;
          assert.equal(options.executionLease, lease);
          return failure;
        }
      },
      embeddingService: {
        resolveEmbeddingIdentity: async () => ({ provider: "test", model: "test", dimensions: 2 }),
        embedTexts: async texts => texts.map(() => [1, 0])
      },
      intakeRules: { rag: {} }, normalizeWikiText: text => text,
      cleanPublicPageText: text => text, appendAuditEvent: async () => { audits++; }
    });
    const result = await indexer.indexMaterial({ source: { id: "source", title: "Acme", type: "upload" },
      material: { text: "公司主营企业软件与数据分析。".repeat(50) }, companyName: "Acme", context: { executionLease: lease } });
    assert.equal(result, failure);
    assert.equal(cleanups, failureAt === "write" ? 0 : 1);
    assert.equal(audits, 0);
  });
}
