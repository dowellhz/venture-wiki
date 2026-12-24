"use strict";

const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");
const { createPostgresPipelineCheckpointStore } = require("../../storage/postgres/knowledge-operations/postgres-pipeline-checkpoint-store.js");
const { createPersonDuplicateAiJudgeService } = require("../../person/services/person-duplicate-ai-judge-service.js");
const { createPersonDuplicateJudgePipelineService } = require("../../person/services/person-duplicate-judge-pipeline-service.js");
const { writeStderr } = require("../../shared/cli-output.js");

const FAULT = "after-model-checkpoint";

function parseTarget(args) {
  const [host, port, schema, fault] = args;
  if (args.length !== 4 || host !== "/tmp" || !/^\d+$/.test(port || "")
    || !/^rag_recovery_check_\d+$/.test(schema || "") || ![FAULT, ""].includes(fault)) {
    throw new Error("Invalid disposable person duplicate recovery target");
  }
  return { target: { host, port: Number(port), database: "postgres" }, schema, fault };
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
      failure = new Error("Person duplicate recovery worker exceeded 20s deadline");
      child.kill("SIGKILL");
    }, 20000);
    child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-8000); });
    child.on("error", (error) => { failure = error; });
    child.on("message", (message) => {
      if (report || message.phase !== (fault || "completed")) failure = new Error("Unexpected person duplicate barrier");
      else report = message;
      if (fault || failure) child.kill("SIGKILL");
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (!report || (fault ? signal !== "SIGKILL" : code !== 0)) {
        return reject(new Error(`Person duplicate recovery worker failed: ${code}/${signal}: ${stderr}`));
      }
      resolve(report);
    });
  });
}

async function verifyPersonDuplicateJudgeProcess({ query, target, schema }) {
  await query("CREATE TABLE person_duplicate_transport_calls(id text PRIMARY KEY,count integer NOT NULL)");
  await query("INSERT INTO person_duplicate_transport_calls VALUES('pair',0)");
  const first = await runProcess({ target, schema, fault: FAULT });
  assert.equal(first.fetches, 1);
  let row = (await query("SELECT * FROM wiki_pipeline_stage_checkpoints WHERE namespace='personDuplicateJudge'")).rows[0];
  assert.equal(row.status, "running");
  assert.equal(row.data.partialByStage.judge.modelBudget.calls[0].status, "reserved");
  assert.equal(row.data.partialByStage.judge.modelCheckpointData.personDuplicateJudgeModel.stage, "response");
  await query("UPDATE wiki_pipeline_stage_checkpoints SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1", [row.task_id]);
  const resumed = await runProcess({ target, schema, fault: "" });
  assert.equal(resumed.fetches, 0);
  assert.equal(resumed.decision.recommendedAction, "keep_separate");
  assert.equal((await query("SELECT count FROM person_duplicate_transport_calls WHERE id='pair'")).rows[0].count, 1);
  row = (await query("SELECT * FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [row.task_id])).rows[0];
  assert.equal(row.status, "completed");
  assert.equal(row.data.artifactsByStage.judge.recommendedAction, "keep_separate");
}

async function worker(args) {
  const { target, schema, fault } = parseTarget(args);
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public -c statement_timeout=10000` });
  const query = pool.query.bind(pool);
  let fetches = 0;
  try {
    const baseStore = createPostgresPipelineCheckpointStore({ query });
    const checkpointStore = {
      ...baseStore,
      writePipelineCheckpoint: async (taskId, checkpoint, meta) => {
        const saved = await baseStore.writePipelineCheckpoint(taskId, checkpoint, meta);
        const resultSaved = checkpoint.partialByStage?.judge?.modelCheckpointData?.personDuplicateJudgeModel?.stage === "response";
        if (saved?.ok && fault === FAULT && resultSaved && !checkpoint.completedStages?.includes("judge")) {
          process.send({ phase: fault, fetches });
          await new Promise(() => {});
        }
        return saved;
      }
    };
    const config = { provider: "fixture", model: "duplicate-judge", baseUrl: "https://fixture.invalid", requiresApiKey: false };
    const judgeService = createPersonDuplicateAiJudgeService({
      getModelConfig: () => config,
      appendAuditEvent: async () => {},
      fetchImpl: async () => {
        fetches += 1;
        await query("UPDATE person_duplicate_transport_calls SET count=count+1 WHERE id='pair'");
        return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
          samePerson: false, confidence: 0.99, recommendedAction: "keep_separate", survivorId: "",
          reason: "conflicting employers", supportingSignals: [], conflictSignals: ["employer"]
        }) } }], usage: { total_tokens: 31 } }) };
      }
    });
    const service = createPersonDuplicateJudgePipelineService({
      checkpointStore, judgeService, getModelConfig: () => config, createLeaseId: randomUUID
    });
    const decision = await service.judgeDuplicatePair({
      left: { id: "person-a", title: "同名", personProfile: { currentCompanies: ["A"] } },
      right: { id: "person-b", title: "同名", personProfile: { currentCompanies: ["B"] } }
    });
    process.send({ phase: "completed", fetches, decision });
  } finally {
    await pool.end();
    process.disconnect();
  }
}

if (require.main === module) worker(process.argv.slice(2)).catch((error) => {
  writeStderr(error.stack || error);
  process.exitCode = 1;
});

module.exports = { FAULT, parseTarget, runProcess, verifyPersonDuplicateJudgeProcess };
