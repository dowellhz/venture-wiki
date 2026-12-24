const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;
const DEFAULT_START_DELAY_MS = 15 * 1000;
const DEFAULT_RETRY_MS = 60 * 1000;

function normalizeWikiLintWorkerTiming({
  readEnv = () => "",
  readPositiveInt = readPositiveIntFromReader(readEnv)
} = {}) {
  return {
    intervalMs: readPositiveInt("WIKI_LINT_WORKER_INTERVAL_MS", DEFAULT_INTERVAL_MS),
    startDelayMs: readPositiveInt("WIKI_LINT_WORKER_START_DELAY_MS", DEFAULT_START_DELAY_MS),
    busyRetryMs: readPositiveInt("WIKI_LINT_WORKER_BUSY_RETRY_MS", DEFAULT_RETRY_MS),
    failureRetryMs: readPositiveInt("WIKI_LINT_WORKER_FAILURE_RETRY_MS", DEFAULT_RETRY_MS),
    runOnStart: String(readEnv("WIKI_LINT_WORKER_RUN_ON_START") || "1") !== "0"
  };
}

function shouldScheduleIntervalAfterRun(result = {}) {
  return result?.completed === true || result?.disabled === true;
}

function shouldRetryAfterRunFailure(error) {
  const message = String(error?.message || error || "");
  if (!message) return true;
  if (/State changed during wiki lint/i.test(message)) return true;
  if (/state-changed-during-lint/i.test(message)) return true;
  return true;
}

function readPositiveIntFromReader(readEnv) {
  return (name, fallback) => {
    const value = Number(readEnv(name));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
}

module.exports = {
  DEFAULT_INTERVAL_MS,
  DEFAULT_START_DELAY_MS,
  DEFAULT_RETRY_MS,
  normalizeWikiLintWorkerTiming,
  shouldScheduleIntervalAfterRun,
  shouldRetryAfterRunFailure
};
