"use strict";

const { spawn } = require("node:child_process");
const readline = require("node:readline");

function createCrawl4AIBrowserClient({
  pythonPath,
  scriptPath,
  spawnImpl = spawn,
  defaultTimeoutMs = 30000,
  maxPending = 50,
  logger = null
} = {}) {
  let child = null;
  let reader = null;
  let sequence = 0;
  const pending = new Map();

  async function extract(url, { signal, timeoutMs = defaultTimeoutMs, refresh = false } = {}) {
    if (!String(url || "").trim()) throw new Error("crawl4ai url is required");
    if (pending.size >= maxPending) throw new Error("crawl4ai browser queue is full");
    if (signal?.aborted) throw abortError();
    ensureProcess();
    const id = String(++sequence);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        rejectPending(id, new Error("crawl4ai browser timeout"));
        stopProcess(new Error("crawl4ai browser request timed out"));
      }, timeoutMs);
      const onAbort = () => {
        rejectPending(id, abortError());
        stopProcess(abortError());
      };
      signal?.addEventListener?.("abort", onAbort, { once: true });
      pending.set(id, {
        resolve,
        reject,
        cleanup: () => {
          clearTimeout(timer);
          signal?.removeEventListener?.("abort", onAbort);
        }
      });
      child.stdin.write(`${JSON.stringify({
        id,
        url: String(url).trim(),
        timeoutMs,
        refresh: refresh === true
      })}\n`, (error) => {
        if (error) rejectPending(id, error);
      });
    });
  }

  function ensureProcess() {
    if (child && !child.killed) return;
    if (!pythonPath || !scriptPath) throw new Error("crawl4ai browser runtime is not configured");
    const spawned = spawnImpl(pythonPath, [scriptPath], {
      stdio: ["pipe", "pipe", "pipe"]
    });
    child = spawned;
    reader = readline.createInterface({ input: spawned.stdout });
    reader.on("line", handleLine);
    spawned.stderr.on("data", (chunk) => logger?.warn?.(String(chunk).trim()));
    spawned.on("error", (error) => {
      if (child === spawned) stopProcess(error);
    });
    spawned.on("close", (code, signal) => {
      if (child !== spawned) return;
      stopProcess(new Error(`crawl4ai browser exited (${code ?? signal ?? "unknown"})`), false);
    });
  }

  function handleLine(line) {
    let payload;
    try {
      payload = JSON.parse(line);
    } catch {
      logger?.warn?.(`crawl4ai browser emitted invalid JSON: ${String(line).slice(0, 300)}`);
      return;
    }
    const request = pending.get(String(payload.id || ""));
    if (!request) return;
    pending.delete(String(payload.id));
    request.cleanup();
    if (payload.ok === false) {
      request.reject(new Error(payload.error || "crawl4ai browser failed"));
      return;
    }
    request.resolve(payload.result || {});
  }

  function rejectPending(id, error) {
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    request.cleanup();
    request.reject(error);
  }

  function stopProcess(error = new Error("crawl4ai browser stopped"), kill = true) {
    const current = child;
    child = null;
    reader?.close();
    reader = null;
    if (kill && current && !current.killed) current.kill("SIGTERM");
    for (const id of Array.from(pending.keys())) rejectPending(id, error);
  }

  async function close() {
    stopProcess(new Error("crawl4ai browser client closed"));
  }

  function stats() {
    return {
      running: Boolean(child && !child.killed),
      pending: pending.size,
      requests: sequence
    };
  }

  return { close, extract, stats };
}

function abortError() {
  const error = new Error("crawl4ai browser request aborted");
  error.name = "AbortError";
  return error;
}

module.exports = { createCrawl4AIBrowserClient };
