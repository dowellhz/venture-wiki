"use strict";

const path = require("node:path");
const { fork } = require("node:child_process");

function runHtmlFallbackExtraction(payload = {}, {
  timeoutMs = 8000,
  signal = null,
  createWorker = createHtmlFallbackWorker
} = {}) {
  return new Promise((resolve, reject) => {
    const worker = createWorker(payload);
    let settled = false;
    let timer = null;
    const abort = () => {
      const error = new Error("html fallback extraction aborted");
      error.name = "AbortError";
      finish(reject, error);
    };
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate?.();
      signal?.removeEventListener?.("abort", abort);
      callback(value);
    };
    timer = setTimeout(() => {
      finish(reject, new Error("html fallback extraction timeout"));
    }, Math.max(1, Number(timeoutMs) || 8000));
    worker.once("message", (message) => {
      if (message?.ok) finish(resolve, Array.isArray(message.candidates) ? message.candidates : []);
      else finish(reject, new Error(message?.error || "html fallback extraction failed"));
    });
    worker.once("error", (error) => finish(reject, error));
    worker.once("exit", (code) => {
      if (!settled) finish(reject, new Error(`html fallback worker exited ${code}`));
    });
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener?.("abort", abort, { once: true });
  });
}

function createHtmlFallbackWorker(payload) {
  // V8 fatal errors during synchronous ESM loading must not terminate the HTTP
  // process. A subprocess also makes timeout cancellation a process boundary.
  const child = fork(path.join(__dirname, "html-fallback-extraction-worker.js"), [], {
    stdio: ["ignore", "ignore", "ignore", "ipc"]
  });
  child.terminate = () => child.kill("SIGTERM");
  child.send(payload, (error) => { if (error) child.emit("error", error); });
  return child;
}

module.exports = { runHtmlFallbackExtraction };
