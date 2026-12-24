const { setMaxListeners } = require("node:events");

function createAbortError(message = "任务已终止") {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

function createManagedAbortController() {
  const controller = new AbortController();
  setAbortSignalMaxListeners(controller.signal);
  return controller;
}

function setAbortSignalMaxListeners(signal) {
  if (!signal) return;
  try {
    setMaxListeners(0, signal);
  } catch {
    // Older runtimes can reject EventTarget max listener tuning; cancellation still works.
  }
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw createAbortError();
}

function isAbortError(error) {
  return error?.name === "AbortError" || /aborted|abort|任务已终止|The operation was aborted/i.test(String(error?.message || error || ""));
}

function signalWithTimeout(parentSignal, timeoutMs) {
  const controller = createManagedAbortController();
  let timedOut = false;
  const safeAbort = () => {
    try {
      if (!controller.signal.aborted) controller.abort();
    } catch {
      // Some abort listeners can throw synchronously; timeout cancellation should not crash the server.
    }
  };
  const timeout = setTimeout(() => {
    timedOut = true;
    safeAbort();
  }, timeoutMs);
  const abort = () => safeAbort();
  if (parentSignal?.aborted) safeAbort();
  else {
    setAbortSignalMaxListeners(parentSignal);
    parentSignal?.addEventListener("abort", abort, { once: true });
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    clear() {
      clearTimeout(timeout);
      parentSignal?.removeEventListener("abort", abort);
    }
  };
}

module.exports = {
  createAbortError,
  createManagedAbortController,
  isAbortError,
  signalWithTimeout,
  throwIfAborted
};
