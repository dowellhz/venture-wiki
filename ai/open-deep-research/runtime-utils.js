"use strict";

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      rejectAbortError(reject);
      return;
    }
    const timeout = setTimeout(resolve, ms);
    const abort = () => {
      clearTimeout(timeout);
      rejectAbortError(reject);
    };
    signal?.addEventListener?.("abort", abort, { once: true });
  });
}

function rejectAbortError(reject) {
  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  reject(error);
}

module.exports = {
  sleep
};
