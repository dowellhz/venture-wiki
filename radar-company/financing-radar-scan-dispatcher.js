"use strict";

const { Result } = require("../shared/result.js");

function createFinancingRadarScanDispatcher({ scanJobs, runner, readConfig, prepareBudget = null, checkpoints = null, getCrawlerRuntime = null }) {
  async function consumePending(config) {
    if (runner.isRunning()) return null;
    return scanJobs.consumeOne(async job => {
      const prepared = prepareBudget ? await prepareBudget(job) : { ok: true, context: {} };
      if (!prepared?.ok) throw Object.assign(new Error(prepared?.error || "扫描模型预算不可用"), {
        code: prepared?.code || "RADAR_MODEL_BUDGET_UNAVAILABLE"
      });
      const scanConfig = config || await readConfig();
      const scanCrawlerRuntime = scanConfig.configuredSearchEnabled && getCrawlerRuntime ? await getCrawlerRuntime() : null;
      const checkpointConfig = { ...scanConfig, searchRuntimeRevision: scanCrawlerRuntime?.checkpointRevision };
      return runner.runOnce(job.payload?.reason || "manual-job", scanConfig, {
        ...prepared.context, job, scanCrawlerRuntime, scanCheckpoint: checkpoints?.open(job, checkpointConfig)
      });
    });
  }

  async function runOnce(reason, config) {
    const queued = await scanJobs.enqueue({ actor: "融资雷达调度", reason });
    if (!queued?.ok) throw Object.assign(new Error(queued?.error || "扫描任务持久化失败"), { code: "RADAR_SCAN_QUEUE_UNAVAILABLE" });
    const result = await consumePending(config);
    return result || Result.ok({ accepted: true, jobId: queued.jobId, waiting: true });
  }

  return { consumePending, runOnce, isRunning: () => runner.isRunning() };
}

module.exports = { createFinancingRadarScanDispatcher };
