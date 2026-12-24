"use strict";

const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { mkdir, mkdtemp, readFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { createStructuredJsonModelService } = require("../../ai/structured-json-model-service.js");
const {
  createFinancingReportFactAuditService
} = require("../../financing-analysis/financing-report-fact-audit-service.js");
const { createNodeFileStorage } = require("../../shared/node-file-storage.js");
const {
  createWeeklyFinancingResearchRunner
} = require("../../weekly-financing/weekly-financing-research-runner.js");
const {
  createResearchInputRevision,
  digestPaths
} = require("../../weekly-financing/weekly-financing-service-utils.js");
const { writeStderr } = require("../../shared/cli-output.js");

const FAULT = "after-weekly-audit-checkpoint";
const DIGEST = {
  id: "weekly-model-recovery",
  from: "2026-09-21",
  to: "2026-09-27",
  variant: "ai",
  cnEvents: [],
  overseasEvents: []
};
const PROMPT = "stable weekly recovery prompt";
const REPORT = "# AI 融资周报\n\n已确认的周报正文。";

function parseTarget(args) {
  const [rootDir, fault = ""] = args;
  const resolved = path.resolve(String(rootDir || ""));
  const allowedPrefix = path.join(path.resolve(tmpdir()), "weekly-financing-model-recovery-");
  if (args.length !== 2 || !resolved.startsWith(allowedPrefix) || ![FAULT, ""].includes(fault)) {
    throw new Error("Invalid disposable weekly financing recovery target");
  }
  return { rootDir: resolved, fault };
}

async function verifyWeeklyFinancingModelRecoveryProcess() {
  const rootDir = await mkdtemp(path.join(tmpdir(), "weekly-financing-model-recovery-"));
  try {
    const first = await runProcess(rootDir, FAULT);
    assert.equal(first.models, 1);
    const checkpointPath = digestPaths(rootDir, createNodeFileStorage()).researchCheckpoint;
    const checkpoint = JSON.parse(await readFile(checkpointPath, "utf8"));
    assert.ok(Object.keys(checkpoint).some(key => key.startsWith("structuredJson_")));

    const restored = await runProcess(rootDir, "");
    assert.equal(restored.models, 0);
    assert.equal(restored.auditUnavailable, false);
    assert.equal(restored.issueCount, 0);
    return { rootDir, first, restored };
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
}

function runProcess(rootDir, fault) {
  parseTarget([rootDir, fault]);
  return new Promise((resolve, reject) => {
    const child = fork(__filename, [rootDir, fault], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
    let report;
    let failure;
    let stderr = "";
    const timer = setTimeout(() => {
      failure = new Error("Weekly financing recovery worker exceeded 20s deadline");
      child.kill("SIGKILL");
    }, 20000);
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8000); });
    child.on("error", error => { failure = error; });
    child.on("message", message => {
      if (report || message.phase !== (fault || "completed")) {
        failure = new Error(`Unexpected weekly financing barrier: ${JSON.stringify(message)}`);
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
        return reject(new Error(`Weekly financing recovery worker failed: ${code}/${signal}: ${stderr}`));
      }
      resolve(report);
    });
  });
}

async function worker(args) {
  const { rootDir, fault } = parseTarget(args);
  await mkdir(rootDir, { recursive: true });
  const baseStorage = createNodeFileStorage();
  let models = 0;
  let barrierSent = false;
  const storage = {
    ...baseStorage,
    writeJson: async (filePath, value) => {
      await baseStorage.writeJson(filePath, value);
      if (fault === FAULT && !barrierSent && filePath.endsWith("research-checkpoint.json")
        && Object.keys(value || {}).some(key => key.startsWith("structuredJson_"))) {
        barrierSent = true;
        process.send({ phase: FAULT, models });
        await new Promise(() => {});
      }
    }
  };
  const structuredJsonModelService = createStructuredJsonModelService({
    getModelConfig: () => ({
      model: "fixture",
      provider: "deepseek",
      baseUrl: "https://model.invalid/v1",
      apiKey: "fixture-key"
    }),
    signalWithTimeout: signal => ({ signal, clear() {} }),
    readRuntimeEnv: () => "",
    recordUsage: async () => {},
    fetchImpl: async () => {
      models += 1;
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({
            issues: [],
            contentIssues: [],
            insightQuality: { overall: 5, warnings: [] }
          }) } }]
        })
      };
    }
  });
  const auditService = createFinancingReportFactAuditService({ structuredJsonModelService });
  const researchService = {
    runWeeklyFinancingResearch: async ({ executionContext }) => {
      const audited = await auditService.auditReport({ digest: DIGEST, report: REPORT, sources: [] }, executionContext);
      assert.equal(audited.ok, true);
      return {
        ok: true,
        status: "completed",
        report: REPORT,
        sources: [],
        auditUnavailable: audited.auditUnavailable,
        issueCount: audited.issues.length
      };
    }
  };
  const result = await createWeeklyFinancingResearchRunner({ researchService, storage }).run({
    digest: DIGEST,
    prompt: PROMPT,
    outputDir: rootDir
  });
  const inputRevision = createResearchInputRevision(DIGEST, PROMPT, "");
  const checkpoint = await storage.readJson(digestPaths(rootDir, storage).researchCheckpoint, null);
  assert.equal(checkpoint.inputRevision, inputRevision);
  process.send({
    phase: "completed",
    models,
    auditUnavailable: result.auditUnavailable,
    issueCount: result.issueCount
  });
  process.disconnect();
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
  verifyWeeklyFinancingModelRecoveryProcess
};
