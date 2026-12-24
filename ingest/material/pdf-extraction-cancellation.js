"use strict";
const { createAbortError } = require("../../storage/jobs/job-abort.js");

async function runCancellablePdfOperation(operation, { signal, cancel, cleanupLate } = {}) {
  const aborted = createAbortError("PDF 解析已取消");
  if (signal?.aborted) throw aborted;
  if (!signal?.addEventListener) return operation();
  let cancelled = false;
  let started = false;
  let rejectAbort;
  const interruption = new Promise((_resolve, reject) => { rejectAbort = reject; });
  const interrupt = () => {
    cancelled = true;
    aborted.cause = signal.reason;
    rejectAbort(aborted);
    Promise.resolve().then(() => cancel?.()).catch(error => { aborted.cleanupError = error.message || String(error); });
  };
  signal.addEventListener("abort", interrupt, { once: true });
  try {
    if (signal.aborted) interrupt();
    const running = Promise.resolve().then(() => {
      if (cancelled) throw aborted;
      started = true;
      return operation();
    }).then(result => {
      if (cancelled) throw aborted;
      return result;
    }).finally(async () => {
      if (cancelled && started) {
        try { await cleanupLate?.(); }
        catch (error) { aborted.cleanupError = error.message || String(error); }
      }
    });
    return await Promise.race([running, interruption]);
  } finally {
    signal.removeEventListener("abort", interrupt);
  }
}

function oncePdfCleanup(cleanup) {
  let pending;
  return () => (pending ||= Promise.resolve().then(cleanup));
}

module.exports = { runCancellablePdfOperation, oncePdfCleanup };
