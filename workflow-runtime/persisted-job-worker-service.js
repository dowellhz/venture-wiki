"use strict";
const { DEFAULT_JOB_STALE_RUNNING_MS } = require("../storage/jobs/job-lease-policy.js");

function createPersistedJobWorkerService({
  lifecycle,
  jobTypes = [],
  createRunner,
  pollMs = 5_000,
  concurrency = 1,
  staleRunningMs = DEFAULT_JOB_STALE_RUNNING_MS,
  closeResources = async () => {},
  logger = null,
  exit = () => {},
  setTimer = setInterval,
  clearTimer = clearInterval
} = {}) {
  if (typeof lifecycle?.resume !== "function") throw new TypeError("job lifecycle required");
  if (typeof createRunner !== "function") throw new TypeError("createRunner required");
  const ownedTypes = [...new Set(jobTypes.map((value) => String(value || "").trim()).filter(Boolean))];
  if (!ownedTypes.length) throw new TypeError("jobTypes required");
  let stopping = false;
  let timer = null;

  async function poll() {
    if (stopping) return;
    const available = Math.max(0, concurrency - lifecycle.activeCount());
    if (!available) return;
    const result = await lifecycle.resume(createRunner, {
      types: ownedTypes,
      maxResume: concurrency,
      staleRunningMs
    });
    if (result?.resumed?.length) logger?.info?.(`resumed jobs: ${result.resumed.join(", ")}`);
    return result;
  }

  async function start() {
    await lifecycle.cleanup({ staleRunningMs });
    await poll();
    timer = setTimer(() => poll().catch(reportError), pollMs);
    logger?.info?.(`started; types=${ownedTypes.join(",")}; concurrency=${concurrency}`);
  }

  async function shutdown(reason, { exitCode = 0 } = {}) {
    if (stopping) return;
    stopping = true;
    if (timer) clearTimer(timer);
    await lifecycle.markForResume(reason).catch(reportError);
    await closeResources().catch(reportError);
    logger?.info?.("stopped");
    exit(exitCode);
  }

  function reportError(error) {
    logger?.error?.(error?.message || String(error));
  }

  return Object.freeze({ poll, shutdown, start });
}

module.exports = { createPersistedJobWorkerService };
