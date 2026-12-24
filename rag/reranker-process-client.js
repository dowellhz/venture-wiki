"use strict";

const { spawn } = require("node:child_process");

function createRerankerProcessClient({
  python, runner, model, spawnProcess = spawn,
  maxPending = 64, terminateGraceMs = 1000
} = {}) {
  let child = null, activeId = null, stopping = false, closing = false;
  let stdoutBuffer = "", stderrBuffer = "", requestSequence = 0, killTimer = null;
  const pending = new Map();
  const queueLimit = Math.min(1024, Math.max(1, Number.parseInt(maxPending, 10) || 64));

  function score({ query = "", documents = [], timeoutMs = 30000, signal = null } = {}) {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    if (!query || !documents.length) return Promise.resolve([]);
    if (pending.size >= queueLimit) return Promise.reject(Object.assign(new Error("reranker queue capacity exceeded"), { code: "RERANKER_QUEUE_FULL" }));
    return new Promise((resolve, reject) => {
      const id = `rerank_${++requestSequence}`;
      const timeout = setTimeout(() => cancel(id, new Error(`reranker request timed out after ${timeoutMs}ms`)), normalizeTimeout(timeoutMs));
      const onAbort = () => cancel(id, abortError(signal));
      pending.set(id, { resolve, reject, timeout, signal, onAbort, query, documents });
      signal?.addEventListener?.("abort", onAbort, { once: true });
      pump();
    });
  }

  function pump() {
    if (activeId || stopping || closing || !pending.size) return;
    const [id, request] = pending.entries().next().value;
    if (request.signal?.aborted) { settle(id, abortError(request.signal)); pump(); return; }
    let process;
    try { process = ensureProcess(); }
    catch (error) { for (const key of [...pending.keys()]) settle(key, error); return; }
    activeId = id;
    try {
      process.stdin.write(`${JSON.stringify({ id, query: request.query, documents: request.documents })}\n`, error => {
        if (error) cancel(id, error);
      });
    } catch (error) { cancel(id, error); }
  }

  function ensureProcess() {
    if (child && child.exitCode == null && child.stdin?.writable) return child;
    const next = spawnProcess(python, [runner, "--model", model, "--serve"], { stdio: ["pipe", "pipe", "pipe"] });
    child = next; stdoutBuffer = ""; stderrBuffer = "";
    next.stdout.setEncoding("utf8"); next.stderr.setEncoding("utf8");
    next.stdin.on("error", error => {
      if (next !== child || stopping) return;
      if (activeId) cancel(activeId, error);
      else stopProcess();
    });
    next.stdout.on("data", chunk => consumeStdout(next, chunk));
    next.stderr.on("data", chunk => { if (next === child) stderrBuffer = `${stderrBuffer}${chunk}`.slice(-4000); });
    next.on("error", error => {
      if (next !== child) return;
      for (const id of [...pending.keys()]) settle(id, error);
      if (!next.pid) { child = null; stopping = false; }
      else stopProcess();
    });
    next.on("exit", (code, signal) => {
      if (next !== child) return;
      const wasStopping = stopping;
      child = null; stopping = false;
      if (killTimer) clearTimeout(killTimer);
      killTimer = null;
      if (!wasStopping) {
        const error = new Error(buildExitReason(code, signal, stderrBuffer));
        for (const id of [...pending.keys()]) settle(id, error);
      }
      activeId = null;
      pump();
    });
    return next;
  }

  function cancel(id, error) {
    if (!pending.has(id)) return;
    if (id === activeId) {
      // Keep the process slot occupied until exit: queued work has never been sent.
      stopping = true;
      settle(id, error);
      stopProcess();
    } else { settle(id, error); pump(); }
  }

  function stopProcess() {
    const current = child;
    if (!current) { stopping = false; pump(); return; }
    stopping = true;
    if (!killTimer) {
      killTimer = setTimeout(() => {
        if (child === current && stopping) current.kill("SIGKILL");
      }, Math.max(1, Number(terminateGraceMs) || 1000));
      killTimer.unref?.();
    }
    current.kill("SIGTERM");
  }

  function consumeStdout(process, chunk) {
    if (process !== child || stopping) return;
    stdoutBuffer += chunk;
    let newlineIndex = stdoutBuffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = stdoutBuffer.slice(0, newlineIndex).trim();
      stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
      consumeLine(line);
      newlineIndex = stdoutBuffer.indexOf("\n");
    }
  }

  function consumeLine(line) {
    if (!line.startsWith("{")) return;
    let payload;
    try { payload = JSON.parse(line); } catch { return; }
    if (!payload.id || payload.id !== activeId || !pending.has(payload.id)) return;
    if (payload.error) settle(payload.id, new Error(payload.error));
    else if (!Array.isArray(payload.scores)) settle(payload.id, new Error("reranker response is missing scores"));
    else settle(payload.id, null, payload.scores);
    pump();
  }

  function settle(id, error, scores = []) {
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    if (activeId === id) activeId = null;
    clearTimeout(request.timeout);
    request.signal?.removeEventListener?.("abort", request.onAbort);
    if (error) request.reject(error); else request.resolve(scores);
  }

  function close() {
    closing = true;
    for (const id of [...pending.keys()]) settle(id, new Error("reranker process closed"));
    if (child) stopProcess();
    closing = false;
  }
  return { close, score };
}

function buildExitReason(code, signal, stderr) {
  const suffix = String(stderr || "").trim();
  const status = signal ? `signal ${signal}` : `code ${code}`;
  return [`reranker process exited with ${status}`, suffix].filter(Boolean).join(": ");
}

function abortError(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  return new DOMException("任务已终止", "AbortError");
}

function normalizeTimeout(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 30000;
}

module.exports = { createRerankerProcessClient };
