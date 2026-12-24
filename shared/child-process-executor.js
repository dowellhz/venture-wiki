"use strict";
const { execFile } = require("node:child_process");
const { createAbortError } = require("../storage/jobs/job-abort.js");

function createChildProcessExecutor({ execFileImpl = execFile } = {}) {
  return (file, args, options = {}) => new Promise((resolve, reject) => {
    const { signal, ...spawnOptions } = options;
    if (signal?.aborted) throw createAbortError();
    let result;
    let closed = false;
    let aborted;
    const finish = () => {
      if (!closed || !result) return;
      if (aborted) reject(aborted);
      else if (result.error) reject(result.error);
      else resolve({ stdout: result.stdout, stderr: result.stderr });
    };
    const child = execFileImpl(file, args, spawnOptions, (error, stdout, stderr) => {
      result = { error, stdout, stderr };
      finish();
    });
    const abort = () => {
      aborted = createAbortError();
      aborted.cause = signal.reason;
      try { child.kill(options.killSignal || "SIGTERM"); }
      catch (error) { aborted.cleanupError = error.message || String(error); }
    };
    // execFile does not forward killSignal to spawn's AbortSignal handler on all Node versions.
    // Own cancellation, and keep temporary inputs alive until the process closes.
    child.once("close", () => {
      closed = true;
      signal?.removeEventListener("abort", abort);
      finish();
    });
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}
const executeChildProcess = createChildProcessExecutor();
module.exports = { createChildProcessExecutor, executeChildProcess };
