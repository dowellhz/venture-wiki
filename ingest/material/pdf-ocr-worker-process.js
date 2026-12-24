"use strict";
const { fork } = require("node:child_process");
const path = require("node:path");
const { createAbortError, throwIfAborted } = require("../../storage/jobs/job-abort.js");

function createPdfOcrWorkerFactory({ forkProcess = fork } = {}) {
  return (langPath, { signal, onProgress } = {}) => {
    throwIfAborted(signal);
    return new Promise((resolve, reject) => {
      const child = forkProcess(path.join(__dirname, "pdf-ocr-worker-child.js"), [], {
        serialization: "advanced", stdio: ["ignore", "ignore", "ignore", "ipc"], execArgv: []
      });
      let closed = false;
      let stopping = false;
      let failure;
      let ready = false;
      let pending;
      let sequence = 0;
      let closeResolve;
      const closing = new Promise(done => { closeResolve = done; });
      const stop = error => {
        failure ||= error;
        if (!closed && !stopping) {
          stopping = true;
          child.kill("SIGKILL");
        }
        return closing;
      };
      const abort = () => stop(createAbortError("PDF OCR 已取消"));
      const send = message => {
        try { child.send(message, error => { if (error && !closed) stop(error); }); }
        catch (error) { stop(error); }
      };
      const worker = {
        recognize(image) {
          if (stopping || closed) return Promise.reject(failure || new Error("OCR worker 已退出"));
          if (pending) return Promise.reject(new Error("OCR worker 已有识别请求"));
          return new Promise((resolveResult, rejectResult) => {
            pending = { id: ++sequence, resolve: resolveResult, reject: rejectResult };
            send({ type: "recognize", id: pending.id, image });
          });
        },
        terminate: () => stop(new Error("OCR worker 已终止"))
      };
      child.on("message", message => {
        if (stopping || closed) return;
        if (message?.type === "ready" && !ready) { ready = true; resolve(worker); }
        else if (message?.type === "result" && pending?.id === message.id) {
          const request = pending; pending = null; request.resolve({ data: { text: message.text } });
        } else if (message?.type === "error") stop(new Error(message.error || "OCR worker 失败"));
        else if (message?.type === "progress") {
          try { onProgress?.(message.event); } catch (error) { stop(error); }
        }
      });
      child.once("error", stop);
      child.once("close", (code, exitSignal) => {
        closed = true;
        signal?.removeEventListener("abort", abort);
        const error = failure || new Error(`OCR worker 意外退出：${exitSignal || code}`);
        if (!ready) reject(error);
        pending?.reject(error); pending = null;
        closeResolve();
      });
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      else send({ type: "initialize", langPath });
    });
  };
}
module.exports = { createPdfOcrWorkerFactory };
