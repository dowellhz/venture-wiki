"use strict";

function withHardTimeout(run, timeoutMs, message, options = {}) {
  const limit = Number(timeoutMs);
  if (typeof run !== "function") throw new TypeError("run is required");
  if (!Number.isFinite(limit) || limit <= 0) return Promise.resolve().then(run);
  const setTimer = options.setTimer || setTimeout;
  const clearTimer = options.clearTimer || clearTimeout;
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeout = setTimer(() => {
      if (settled) return;
      settled = true;
      try { options.onTimeout?.(); } catch {}
      const error = new Error(message || `Operation hard timeout after ${limit}ms`);
      error.code = options.code || "HARD_TIMEOUT";
      reject(error);
    }, limit);
    Promise.resolve()
      .then(run)
      .then((value) => {
        if (settled) return;
        settled = true;
        clearTimer(timeout);
        resolve(value);
      }, (error) => {
        if (settled) return;
        settled = true;
        clearTimer(timeout);
        reject(error);
      });
  });
}

module.exports = { withHardTimeout };
