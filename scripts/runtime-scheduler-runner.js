"use strict";

async function runNamedSchedulers(schedulers = []) {
  const active = schedulers.filter((scheduler) => typeof scheduler?.runIfDue === "function");
  const results = await Promise.allSettled(active.map((scheduler) => scheduler.runIfDue()));
  const failures = results.flatMap((result, index) => {
    if (result.status !== "rejected") return [];
    const scheduler = active[index];
    return [{
      name: String(scheduler.name || `scheduler-${index + 1}`),
      error: result.reason instanceof Error ? result.reason : new Error(String(result.reason))
    }];
  });
  if (!failures.length) return Object.freeze({ ok: true, completed: active.length });
  const failureSummary = failures.map(({ name, error: cause }) => {
    const code = String(cause.code || "").trim();
    const detail = String(cause.message || cause);
    return `${name} [${code ? `${code}: ` : ""}${detail}]`;
  }).join(", ");
  const error = new AggregateError(
    failures.map((failure) => failure.error),
    `Scheduler run failed: ${failureSummary}`
  );
  error.code = "RUNTIME_SCHEDULER_RUN_FAILED";
  error.failures = Object.freeze(failures.map(({ name, error: cause }) => Object.freeze({
    name,
    code: String(cause.code || ""),
    message: String(cause.message || cause)
  })));
  throw error;
}

module.exports = { runNamedSchedulers };
