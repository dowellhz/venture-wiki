"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { US_COMPANY_OPERATIONAL_CTE } = require("../storage/postgres/us-company/postgres-us-company-operational-projection.js");
const { createPostgresUsCompanyRadarStore } = require("../storage/postgres/postgres-us-company-radar-store.js");
const { readUsCompanyWorkflowGroups } = require("../storage/postgres/us-company/postgres-us-company-workflow-summary.js");

const databaseUrl = String(process.env.POSTGRES_MIGRATION_TEST_DATABASE_URL || "");
const required = process.env.POSTGRES_MIGRATION_TEST_REQUIRED === "1";

test("compact radar operations preserve legacy metrics and workflow groups without retaining evidence", {
  skip: !databaseUrl && !required
}, async () => {
  assert.ok(databaseUrl, "Isolated PostgreSQL test URL is required");
  const { Client } = require("pg");
  const client = new Client({ connectionString: databaseUrl });
  const schema = `radar_operations_test_${process.pid}_${Date.now()}`;
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    await client.query(`CREATE TABLE wiki_us_company_radar_candidates (id text, status text, updated_at timestamptz, data jsonb);
      CREATE TABLE wiki_us_company_radar_runs (id text);
      CREATE TABLE wiki_us_companies (id text, status text);
      CREATE TABLE wiki_entries (id text, status text, entry_type text);
      INSERT INTO wiki_us_companies VALUES ('company','已发布');`);
    const recent = new Date(Date.now() - 3600000).toISOString();
    const cases = [
      ["auto_publish_ready", { ingestStatus: "failed", enrichmentStatus: "succeeded", ingestAttempts: 2,
        publishCheckpoint: { status: "retry_exhausted" }, enrichmentAttempts: "2", sourceStrength: "strong",
        automationDecision: { missing: ["公司定位", "融资字段", "独立来源"], action: "hold" } }],
      ["auto_publish_ready", {}],
      ["published_new", { publishedUsCompanyId: "company", ingestStatus: "completed", ingestCompletedAt: recent }],
      ["archived_china_company", { chinaCompanyReviewStatus: "confirmed", ingestStatus: "failed", archivedAt: recent }],
      ["linked_existing", { linkedEntryId: "entry", matchStatus: "linked_existing" }],
      ["enriched", { ingestStatus: "running", enrichmentStatus: "running", enrichmentStartedAt: "2020-01-01T00:00:00Z" }],
      ["evidence_pending", { entityReviewStatus: "required", ingestAttempts: null, decision: { action: "hold" }, evidenceRetryExhaustedAt: recent }],
      ["evidence_pending", { evidenceRetryExhaustedAt: recent, evidenceRefresh: { sourceUrl: "https://example.test" } }],
      ["discovered", "legacy scalar"], ["discovered", []],
      ["failed", { publishedEntryId: 42, chinaCompanyReviewStatus: "false_positive" }]
    ];
    for (const [index, [status, value]] of cases.entries()) {
      const data = value && !Array.isArray(value) && typeof value === "object"
        ? { ...value, discoveredAt: "2026-01-01T00:00:00Z", sourceText: "retained evidence ".repeat(8000) } : value;
      await client.query("INSERT INTO wiki_us_company_radar_candidates VALUES ($1,$2,now(),$3::jsonb)", [String(index), status, JSON.stringify(data)]);
    }
    const queries = [];
    const query = async sql => { queries.push(sql); return { rows: [] }; };
    await createPostgresUsCompanyRadarStore({ query }).readUsCompanyRadarStatusMetrics();
    await readUsCompanyWorkflowGroups(query);
    const metrics = await createPostgresUsCompanyRadarStore({ query: (sql) => client.query(sql) }).readUsCompanyRadarStatusMetrics();
    assert.equal(metrics.ready, 1);
    assert.equal(metrics.publishRetryExhausted, 1);
    assert.equal(metrics.throughput.published7d, 1);
    assert.equal(metrics.throughput.archived7d, 1);
    assert.equal(metrics.throughput.waitingEvidence, 1);
    for (const sql of [queries[0], queries[2]]) {
      const original = sql.replace(`WITH ${US_COMPANY_OPERATIONAL_CTE},`, "WITH")
        .replace("FROM operational_candidates", "FROM wiki_us_company_radar_candidates");
      const normalize = rows => rows.map(row => JSON.stringify(row)).sort();
      assert.deepEqual(normalize((await client.query(sql)).rows), normalize((await client.query(original)).rows));
    }
    const compact = (await client.query(`WITH ${US_COMPANY_OPERATIONAL_CTE} SELECT data FROM operational_candidates`)).rows;
    assert.equal(compact.length, cases.length);
    assert.equal(compact.every(row => !Object.hasOwn(row.data, "sourceText")), true);
    assert.ok(JSON.stringify(compact).length < 12000);
  } finally {
    await client.query("RESET search_path");
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  }
});
