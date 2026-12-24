"use strict";
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { Pool } = require("pg");
const { writeStderr } = require("../../shared/cli-output.js");
const { createHash } = require("node:crypto");
const { createHttpRemediationFixture } = require("./radar-http-remediation-fixture.cjs");
function parseWorkerTarget(args) {
  const [host, port, schema, jobId, leaseId, fault] = args;
  if (args.length !== 6 || host !== "/tmp" || !/^[0-9]+$/.test(port || "") || +port < 1 || +port > 65535
    || !/^radar_http_check_[0-9]+$/.test(schema || "") || !jobId || !leaseId || !["", "before-commit", "after-commit"].includes(fault)) {
    throw new Error("Invalid disposable repair worker target");
  }
  return { target: { host, port: +port, database: "postgres" }, schema, jobId, leaseId, fault };
}
function runRepairProcess({ target, schema, jobId, leaseId, fault }) {
  const args = [target.host, String(target.port), schema, jobId, leaseId, fault];
  parseWorkerTarget(args);
  return new Promise((resolve, reject) => {
    const child = fork(__filename, args, { stdio: ["ignore", "ignore", "pipe", "ipc"] });
    let report, error, stderr = "";
    const timer = setTimeout(() => { error = new Error("Repair worker exceeded 30s deadline"); child.kill("SIGKILL"); }, 30000);
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8000); });
    child.on("error", failure => { error = failure; });
    child.on("message", message => {
      if (report || message.phase !== (fault || "completed")) {
        error = new Error("Unexpected worker barrier"); child.kill("SIGKILL"); return;
      }
      report = message;
      if (fault) child.kill("SIGKILL");
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (error) return reject(error);
      if (!report || (fault ? signal !== "SIGKILL" : code !== 0)) return reject(new Error(`Worker failed: ${code}/${signal}: ${stderr}`));
      resolve(report);
    });
  });
}
async function worker(args) {
  const { target, schema, jobId, leaseId, fault } = parseWorkerTarget(args);
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public` });
  const query = pool.query.bind(pool);
  const withClient = async fn => { const client = await pool.connect(); try { return await fn(client); } finally { client.release(); } };
  try {
    const options = { stableHash: value => createHash("sha256").update(JSON.stringify(value)).digest("hex"), dateOrNull: value => value ? new Date(value) : null };
    const f = await createHttpRemediationFixture({ query, withClient, options, seed: false });
    const run = await f.claim(jobId, leaseId);
    const completed = await f.createWorker(fault, async () => {
      process.send({ phase: fault, counts: f.counts() });
      await new Promise(() => {});
    }).createRunner(run.job)(run.context);
    const finalized = await f.jobs.finalizeJob({ ...run.job, status: "completed", result: completed, completedAt: new Date().toISOString() });
    assert.equal(finalized.status, "completed");
    assert.equal(finalized.conflict, undefined);
    process.send({ phase: "completed", counts: f.counts(), completed });
  } finally { await pool.end(); process.disconnect(); }
}
if (require.main === module) worker(process.argv.slice(2)).catch(error => {
  writeStderr(error.stack || error);
  process.exitCode = 1;
});
module.exports = { parseWorkerTarget, runRepairProcess };
