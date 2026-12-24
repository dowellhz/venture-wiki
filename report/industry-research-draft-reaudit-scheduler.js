"use strict";

function createIndustryResearchDraftReauditScheduler({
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
          reportError(new Error(result.error || "行业研究草稿自动复审巡检失败"));
        } else if (result?.queued) {
          log(`industry research draft reaudit jobs queued: ${result.queued}`);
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
  createIndustryResearchDraftReauditScheduler
};
