"use strict";

const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");
const { createResearchAgentService } = require("../../company/research/company-research-agent-service.js");
const { createIngestCheckpointManager } = require("../../ingest-pipeline/ingest-checkpoint.js");
const {
  createMaterialEnrichmentCheckpointContext
} = require("../../ingest/material-enrichment-checkpoint-context.js");
const { writeStderr } = require("../../shared/cli-output.js");

const JOB_ID = "research-planning-process-recovery";
const MATERIAL_KEY = "material_0";
const FAULT = "after-research-plan-model-checkpoint";

function parseTarget(args) {
  const [host, port, schema, fault] = args;
  if (args.length !== 4 || host !== "/tmp" || !/^\d+$/.test(port || "")
    || +port < 1 || +port > 65535 || !/^rag_recovery_check_\d+$/.test(schema || "")
    || ![FAULT, ""].includes(fault)) {
    throw new Error("Invalid disposable research planning recovery target");
  }
  return {
    target: { host, port: +port, database: "postgres" },
    schema,
    fault
  };
}

function runProcess({ target, schema, fault }) {
  const args = [target.host, String(target.port), schema, fault];
  parseTarget(args);
  return new Promise((resolve, reject) => {
    const child = fork(__filename, args, { stdio: ["ignore", "ignore", "pipe", "ipc"] });
    let report;
    let failure;
    let stderr = "";
    const timer = setTimeout(() => {
      failure = new Error("Research planning recovery worker exceeded 20s deadline");
      child.kill("SIGKILL");
    }, 20000);
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8000); });
    child.on("error", error => { failure = error; });
    child.on("message", message => {
      if (report || message.phase !== (fault || "completed")) {
        failure = new Error(`Unexpected research planning barrier: ${JSON.stringify(message)}`);
        child.kill("SIGKILL");
        return;
      }
      report = message;
      if (fault) child.kill("SIGKILL");
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (!report || (fault ? signal !== "SIGKILL" : code !== 0)) {
        return reject(new Error(`Research planning recovery worker failed: ${code}/${signal}: ${stderr}`));
      }
      resolve(report);
    });
  });
}

async function verifyResearchPlanningRecoveryProcess({ query, target, schema }) {
  const firstLease = randomUUID();
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,lease_id,lease_expires_at)
    VALUES ($1,'ingest-materials','running','{}'::jsonb,$2,clock_timestamp()+interval '5 minutes')`,
  [JOB_ID, firstLease]);
  const first = await runProcess({ target, schema, fault: FAULT });
  assert.equal(first.models, 1);

  const checkpoint = (await query("SELECT checkpoint FROM wiki_jobs WHERE id=$1", [JOB_ID])).rows[0].checkpoint;
  const material = checkpoint.ingestMaterials?.[MATERIAL_KEY];
  assert.ok(Object.keys(material || {}).some(key => key.startsWith("companyModelResult_")));
  const secondLease = randomUUID();
  await query("UPDATE wiki_jobs SET lease_id=$2, lease_expires_at=clock_timestamp()+interval '5 minutes' WHERE id=$1", [JOB_ID, secondLease]);
  assert.equal((await query(`UPDATE wiki_jobs SET checkpoint='{}'::jsonb
    WHERE id=$1 AND lease_id=$2 AND status='running' AND lease_expires_at>clock_timestamp()`,
  [JOB_ID, firstLease])).rowCount, 0);

  const restored = await runProcess({ target, schema, fault: "" });
  assert.equal(restored.models, 0);
  assert.match(restored.query, /^Recovery Company CEO/);
  const finalCheckpoint = (await query("SELECT checkpoint FROM wiki_jobs WHERE id=$1", [JOB_ID])).rows[0].checkpoint;
  assert.deepEqual(finalCheckpoint, checkpoint);
}

async function worker(args) {
  const { target, schema, fault } = parseTarget(args);
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public` });
  const query = pool.query.bind(pool);
  let models = 0;
  try {
    const job = (await query("SELECT lease_id,checkpoint FROM wiki_jobs WHERE id=$1", [JOB_ID])).rows[0];
    assert.ok(job?.lease_id);
    const jobContext = {
      jobId: JOB_ID,
      checkpointData: job.checkpoint || {},
      checkpoint: async patch => {
        const saved = await query(`UPDATE wiki_jobs
          SET checkpoint=COALESCE(checkpoint,'{}'::jsonb)||$2::jsonb
          WHERE id=$1 AND lease_id=$3 AND status='running' AND lease_expires_at>clock_timestamp()`,
        [JOB_ID, JSON.stringify(patch), job.lease_id]);
        assert.equal(saved.rowCount, 1, "research planning checkpoint owner must remain current");
        if (fault === FAULT && hasResearchModelResult(patch)) {
          process.send({ phase: fault, models });
          await new Promise(() => {});
        }
        return { ok: true };
      }
    };
    const checkpointManager = createIngestCheckpointManager(jobContext);
    const context = createMaterialEnrichmentCheckpointContext({
      context: jobContext,
      checkpointKey: MATERIAL_KEY,
      materialCheckpoint: checkpointManager.getMaterial(MATERIAL_KEY),
      checkpointManager
    });
    const service = createResearchAgentService({
      crawlerService: { fetchCompanyInfoByQueries: async () => ({ pages: [] }) },
      getModelConfig: () => ({ model: "fixture", provider: "fixture", baseUrl: "https://model.invalid", requiresApiKey: false }),
      appendAuditEvent: async () => {},
      templates: { 公司: ["CEO"] },
      noEvidenceText: "无证据",
      normalizeWikiText: value => String(value || ""),
      signalWithTimeout: () => ({ signal: undefined, clear() {} }),
      isAbortError: () => false,
      getRuntimeValue: key => key === "RESEARCH_AGENT_MAX_ROUNDS" || key === "RESEARCH_AGENT_QUERIES_PER_ROUND" ? "1" : "",
      fetchImpl: async () => {
        models += 1;
        return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
          coverage: [{ field: "CEO", status: "missing", reason: "missing", sourceCount: 0 }],
          queries: [{ section: "CEO", intendedFields: ["CEO"], query: "Recovery Company CEO" }]
        }) } }] }) };
      }
    });
    const plan = await service.planResearchQueries({
      companyName: "Recovery Company",
      text: "stable material evidence"
    }, context);
    process.send({ phase: "completed", models, query: plan.queries[0]?.query || "" });
  } finally {
    await pool.end();
    process.disconnect();
  }
}

function hasResearchModelResult(patch = {}) {
  const material = patch.ingestMaterials?.[MATERIAL_KEY] || {};
  return Object.entries(material).some(([key, value]) => (
    key.startsWith("companyModelResult_")
    && value?.artifactsByStage?.response?.result?.value?.queries
  ));
}

if (require.main === module) {
  worker(process.argv.slice(2)).catch(error => {
    writeStderr(error.stack || error);
    process.exitCode = 1;
  });
}

module.exports = {
  FAULT,
  parseTarget,
  verifyResearchPlanningRecoveryProcess
};
