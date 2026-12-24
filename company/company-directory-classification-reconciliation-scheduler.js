"use strict";

function createCompanyDirectoryClassificationReconciliationScheduler({
  reconciler,
  intervalMs = 15 * 60 * 1000,
  now = () => new Date().toISOString(),
  log = () => {},
  reportError = () => {}
} = {}) {
  let inFlight = null;
  let nextRunAtMs = 0;

  async function runIfDue() {
    if (!reconciler?.reconcile) return null;
    if (inFlight) return inFlight;
    const nowMs = resolveTimestamp(now());
    if (nowMs < nextRunAtMs) return null;
    nextRunAtMs = nowMs + Math.max(1000, Number(intervalMs) || 15 * 60 * 1000);
    inFlight = Promise.resolve()
      .then(() => reconciler.reconcile())
      .then((result) => {
        if (result?.ok === false) {
          reportError(new Error(result.error || "公司目录分类自动巡检失败"));
        } else if (result?.queued || result?.recovered) {
          log(`company classifications queued: ${result.queued || 0}; recovered=${result.recovered || 0}; pending=${result.targets}`);
        }
        return result;
      })
      .catch((error) => {
        reportError(error);
        return null;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  }

  return { runIfDue };
}

function resolveTimestamp(value) {
  const timestamp = Date.parse(String(value || ""));
  return Number.isFinite(timestamp) ? timestamp : Date.now();
}

module.exports = {
  createCompanyDirectoryClassificationReconciliationScheduler
};
