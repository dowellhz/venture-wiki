"use strict";
function createManualEvidenceLeaseMonitor({ checkWork, getClaim, onLost, schedule = setInterval, cancel = clearInterval }) {
  let stopped = false, pending = null;
  function check() {
    if (stopped) return Promise.resolve();
    if (pending) return pending;
    const claim = getClaim();
    pending = Promise.resolve().then(() => checkWork(claim.work)).then(owned => {
      // A completed local checkpoint can advance the version while this read waits for the row lock.
      if (!owned && !stopped && getClaim() === claim) onLost(Object.assign(new Error("候选执行租约已失效"), { code: "RADAR_CANDIDATE_LEASE_LOST" }));
    }, error => {
      if (!stopped) onLost(Object.assign(new Error(error?.message || "候选执行租约校验失败"), { code: "RADAR_CANDIDATE_LEASE_CHECK_FAILED" }));
    }).finally(() => { pending = null; });
    return pending;
  }
  const timer = schedule(check, 5000); timer?.unref?.();
  async function stop() { stopped = true; cancel(timer); await pending; }
  return { check, stop };
}
module.exports = { createManualEvidenceLeaseMonitor };
