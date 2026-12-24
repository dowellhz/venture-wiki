"use strict";
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { Pool } = require("pg");
const { readVectorIndexRevision } = require("../../storage/postgres/postgres-vector-index-revision.js");
const { writeStdout, writeStderr } = require("../../shared/cli-output.js");

function validateTarget(socket, port) {
  if (socket !== "/tmp" || !/^\d+$/.test(port || "") || Number(port) < 1 || Number(port) > 65535) {
    throw new Error("Supply disposable /tmp socket and valid port explicitly");
  }
  return { host: socket, port: Number(port), database: "postgres" };
}

async function verify(socket, port) {
  const target = validateTarget(socket, port);
  const schema = `vector_revision_check_${Date.now()}`;
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public -c statement_timeout=10000` });
  const query = pool.query.bind(pool);
  const revision = (companyName = "", sourceIds = []) => readVectorIndexRevision(pool, { companyName, sourceIds });
  try {
    await query(`CREATE SCHEMA ${schema}`);
    // Only the columns used by revision triggers: no external vector extension required.
    await query("CREATE TABLE wiki_chunks (id text PRIMARY KEY, company_name text, source_id text NOT NULL, content text)");
    await query("INSERT INTO wiki_chunks VALUES ('existing', 'A', 's1', 'before migration')");
    await query(await readFile(path.resolve(__dirname, "../../sql/migrations/202609290003_vector_index_revisions.sql"), "utf8"));
    const initial = await revision("A");
    const unrelated = await revision("B");
    const source = await revision("", ["s1"]);
    const pair = await revision("A", ["s1"]);
    const otherPair = await revision("A", ["s2"]);
    const global = await revision();
    await query("UPDATE wiki_chunks SET content = 'updated' WHERE id = 'existing'");
    assert.notEqual(await revision("A"), initial);
    assert.notEqual(await revision("", ["s1"]), source);
    assert.notEqual(await revision("A", ["s1"]), pair);
    assert.notEqual(await revision(), global);
    assert.equal(await revision("B"), unrelated);
    assert.equal(await revision("A", ["s2"]), otherPair);
    const beforeMove = await revision("A");
    await query("UPDATE wiki_chunks SET company_name = 'B', source_id = 's2'");
    assert.notEqual(await revision("A"), beforeMove);
    assert.notEqual(await revision("B"), unrelated);
    assert.notEqual(await revision("B", ["s2"]), await revision("B", ["s1"]));
    const beforeRollback = await revision();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM wiki_chunks");
      assert.equal(await revision(), beforeRollback, "uncommitted deletion cannot invalidate visible index");
      await client.query("ROLLBACK");
    } finally { client.release(); }
    assert.equal(await revision(), beforeRollback);
    await query("DELETE FROM wiki_chunks");
    assert.notEqual(await revision(), beforeRollback);
    const deleted = await revision("B", ["s2"]);
    await query("INSERT INTO wiki_chunks VALUES ('new', 'B', 's2', 'new'), ('new2', 'B', 's2', 'new2')");
    assert.notEqual(await revision("B", ["s2"]), deleted);
    const { rows } = await query("SELECT revision::text FROM wiki_vector_index_revisions WHERE scope = '[\"company-source\",\"B\",\"s2\"]'");
    assert.equal(rows[0].revision, "3", "bulk insert advances a scope once per statement");
    const emptyCompany = await revision("never-indexed");
    await query("TRUNCATE wiki_chunks");
    assert.notEqual(await revision("never-indexed"), emptyCompany);
    const afterTruncate = await revision();
    await query("TRUNCATE wiki_chunks");
    assert.notEqual(await revision(), afterTruncate, "empty truncate cannot reset epoch");
    const noOp = await revision();
    await query("DELETE FROM wiki_chunks WHERE id = 'missing'");
    assert.equal(await revision(), noOp);
    await Promise.all([
      query("INSERT INTO wiki_chunks VALUES ('parallel1', 'A', 's1', 'x')"),
      query("INSERT INTO wiki_chunks VALUES ('parallel2', 'A', 's1', 'y')")
    ]);
    const concurrent = await query("SELECT revision::text FROM wiki_vector_index_revisions WHERE scope = '[\"company-source\",\"A\",\"s1\"]'");
    assert.equal(concurrent.rows[0].revision, "4", "concurrent commits retain both increments");
    writeStdout("Vector revisions: scoped changes, rollback, deletion, truncate and concurrent writes verified\n");
  } finally {
    await query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await pool.end();
  }
}
if (require.main === module) verify(...process.argv.slice(2)).catch(error => {
  writeStderr(`${error.stack}\n`);
  process.exitCode = 1;
});
module.exports = { validateTarget, verify };
