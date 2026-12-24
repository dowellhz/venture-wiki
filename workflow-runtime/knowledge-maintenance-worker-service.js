"use strict";

function createKnowledgeMaintenanceWorkerService({
  dispatcher,
  workerId,
  pollMs = 5_000,
  batchSize = 50,
  leaseMs = 30_000,
  logger = null,
  healthStore = null,
  closeResources = async () => {},
  setTimer = setInterval,
  clearTimer = clearInterval,
  exit = () => {}
} = {}) {
  if (typeof dispatcher?.drainOnce !== "function") throw new Error("dispatcher is required");
  const owner = requiredString(workerId, "workerId");
  const interval = boundedInteger(pollMs, 100, 300_000, "pollMs");
  const limit = boundedInteger(batchSize, 1, 500, "batchSize");
  const lease = boundedInteger(leaseMs, 1_000, 900_000, "leaseMs");
  let timer = null;
  let polling = false;
  let stopping = false;
  let status = createStatus("created");

  async function start() {
    if (timer || status.state === "running") return;
    stopping = false;
    status = createStatus("starting");
    await publishHealth();
    await poll();
    if (stopping) return;
    timer = setTimer(() => poll().catch(reportError), interval);
    status = {
      ...status,
      state: status.state === "degraded" ? "degraded" : "running",
      startedAt: status.startedAt || new Date().toISOString()
    };
    await publishHealth();
    logger?.info?.(`knowledge maintenance worker started; worker=${owner}; interval=${interval}ms`);
  }

  async function poll() {
    if (stopping || polling) return null;
    polling = true;
    const pollAt = new Date().toISOString();
    try {
      const result = await dispatcher.drainOnce({ workerId: owner, limit, leaseMs: lease });
      if (result?.ok === false) throw new Error(result.error || "outbox drain failed");
      const queue = typeof dispatcher.getHealth === "function"
        ? await dispatcher.getHealth()
        : null;
      status = {
        ...status,
        state: "running",
        lastPollAt: pollAt,
        lastError: "",
        queue,
        totals: addTotals(status.totals, result)
      };
      await publishHealth();
      return result;
    } catch (error) {
      status = { ...status, state: "degraded", lastPollAt: pollAt, lastError: error?.message || String(error) };
      reportError(error);
      await publishHealth();
      return null;
    } finally {
      polling = false;
    }
  }

  async function shutdown(reason = "shutdown", { exitCode = 0 } = {}) {
    if (stopping) return;
    stopping = true;
    if (timer) clearTimer(timer);
    timer = null;
    status = { ...status, state: "stopping", shutdownReason: reason };
    await publishHealth();
    await closeResources().catch(reportError);
    status = { ...status, state: "stopped", stoppedAt: new Date().toISOString() };
    await publishHealth();
    logger?.info?.(`knowledge maintenance worker stopped; reason=${reason}`);
    exit(exitCode);
  }

  function getStatus() {
    return { ...status, totals: { ...status.totals }, workerId: owner };
  }

  function reportError(error) {
    logger?.error?.("knowledge maintenance worker failure", error?.stack || error?.message || error);
  }

  async function publishHealth() {
    if (typeof healthStore?.update !== "function") return;
    await healthStore.update(getStatus()).catch(reportError);
  }

  return Object.freeze({ getStatus, poll, shutdown, start });
}

function createStatus(state) {
  return {
    state,
    startedAt: state === "starting" ? new Date().toISOString() : "",
    stoppedAt: "",
    lastPollAt: "",
    lastError: "",
    queue: null,
    shutdownReason: "",
    totals: { claimed: 0, delivered: 0, retried: 0, deadLettered: 0 }
  };
}

function addTotals(current, result) {
  return Object.fromEntries(Object.keys(current).map((key) => [
    key,
    Number(current[key] || 0) + Number(result?.[key] || 0)
  ]));
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

function boundedInteger(value, minimum, maximum, label) {
  const normalized = Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < minimum || normalized > maximum) {
    throw new Error(`${label} must be an integer between ${minimum} and ${maximum}`);
  }
  return normalized;
}

module.exports = { createKnowledgeMaintenanceWorkerService };
