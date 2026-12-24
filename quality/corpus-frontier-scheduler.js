"use strict";

function createCorpusFrontierScheduler({
  frontierService,
  intervalMs = 5 * 60 * 1000,
  nowMs = () => Date.now(),
  log = () => {},
  reportError = () => {}
} = {}) {
  let running = false;
  let nextRunAt = 0;

  async function runIfDue() {
    const current = nowMs();
    if (running || current < nextRunAt) return { ok: true, skipped: true };
    running = true;
    nextRunAt = current + Math.max(1000, Number(intervalMs || 0));
    try {
      const result = await frontierService.scanNextBatch();
      if (result?.status === "advanced") {
        log(`corpus frontier: scanned=${result.scanned}; queued=${result.queued}; duplicates=${result.duplicates}`);
      }
      return result;
    } catch (error) {
      reportError(error);
      return { ok: false, error: error?.message || String(error) };
    } finally {
      running = false;
    }
  }

  return { runIfDue };
}

module.exports = {
  createCorpusFrontierScheduler
};
