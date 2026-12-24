"use strict";
const { Pool } = require("pg");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { writeStdout, writeStderr } = require("../../shared/cli-output.js");
const { verifyHttpRemediationRecovery } = require("./radar-http-remediation-checks.cjs");
const { verifyHttpApprovalRecovery } = require("./radar-http-approval-checks.cjs");
function parseDisposableTarget(args) {
  const [socket, port] = args;
  if (args.length !== 2 || socket !== "/tmp" || !/^[0-9]+$/.test(port || "") || Number(port) < 1 || Number(port) > 65535) {
    throw new Error("Supply disposable /tmp PostgreSQL socket and port explicitly");
  }
  return { host: socket, port: Number(port), database: "postgres" };
}
async function run(args) {
  const target = parseDisposableTarget(args);
  const schema = `radar_http_check_${Date.now()}`;
  const pool = new Pool({ ...target, application_name: schema, options: `-c search_path=${schema},public` });
  const query = pool.query.bind(pool);
  const withClient = async fn => {
    const client = await pool.connect();
    try { return await fn(client); } finally { client.release(); }
  };
  let created = false;
  try {
    await query(`CREATE SCHEMA ${schema}`); created = true;
    for (const file of ["sql/postgres-wiki-core.sql", "sql/migrations/202609290002_entry_publication_receipts.sql", "sql/migrations/202609300002_entry_delete_identity_tombstones.sql", "sql/migrations/202607230001_wiki_job_leases.sql",
      "sql/migrations/202608010001_financing_radar_candidate_work_items.sql", "sql/migrations/202608040001_company_entry_revision.sql",
      "sql/migrations/202608120002_pipeline_stage_checkpoints.sql", "sql/migrations/202608180001_pipeline_checkpoint_leases.sql"]) {
      await query(await readFile(path.resolve(__dirname, "../..", file), "utf8"));
    }
    const options = { stableHash: value => createHash("sha256").update(JSON.stringify(value)).digest("hex"), dateOrNull: value => value ? new Date(value) : null };
    await verifyHttpApprovalRecovery({ query, withClient, options });
    writeStdout("PASS authenticated HTTP approval preserves draft and original budget across commit failure, expired lease and lost response");
    await verifyHttpRemediationRecovery({ query, withClient, options, target, schema });
    writeStdout("PASS authenticated HTTP repair survives lost enqueue response, SIGKILL after checkpoint and result commit with one original budget charge");
  } finally {
    try { if (created) await query(`DROP SCHEMA ${schema} CASCADE`); } finally { await pool.end(); }
  }
}
if (require.main === module) run(process.argv.slice(2)).catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
module.exports = { parseDisposableTarget };
