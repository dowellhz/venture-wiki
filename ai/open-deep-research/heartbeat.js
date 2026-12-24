"use strict";

function createHeartbeat({
  onHeartbeat = null,
  heartbeatMs = 0,
  checkpoint = null,
  probe = null,
  threadId = "",
  runId = "",
  assistantId = "",
  status = "waiting"
} = {}) {
  const intervalMs = Math.max(0, Number(heartbeatMs) || 0);
  let timer = null;
  const state = { threadId, runId, assistantId, status };

  function update(patch = {}) {
    Object.assign(state, patch || {});
  }

  async function beat({ skipProbe = false } = {}) {
    const updatedAt = new Date().toISOString();
    if (!skipProbe && typeof probe === "function") {
      const patch = await Promise.resolve(probe({ ...state })).catch(() => null);
      if (patch && typeof patch === "object") update(patch);
    }
    await Promise.resolve(checkpoint?.({
      openDeepResearch: {
        threadId: state.threadId || "",
        runId: state.runId || "",
        assistantId: state.assistantId || "",
        status: state.status || "waiting",
        progress: state.progress || null,
        transport: state.transport || null,
        updatedAt
      }
    })).catch(() => {});
    await Promise.resolve(onHeartbeat?.({ ...state, updatedAt })).catch(() => {});
  }

  function start() {
    if (!intervalMs || timer) return;
    timer = setInterval(() => {
      beat().catch(() => {});
    }, intervalMs);
    timer.unref?.();
  }

  function stop() {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  return { update, beat, start, stop };
}

module.exports = {
  createHeartbeat
};
