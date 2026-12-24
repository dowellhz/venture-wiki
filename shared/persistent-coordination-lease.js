"use strict";
const { randomUUID } = require("node:crypto");

function createPersistentCoordinationLease({ store, namespace, durationMs = 90000,
  retryHeartbeat = false, now = Date.now,
  scheduleInterval = setInterval, cancelInterval = clearInterval, createLeaseId = randomUUID }) {
  async function acquire(key) {
    if (!store?.claimPipelineCheckpoint || !store?.renewPipelineCheckpoint) throw new TypeError("Persistent lease store required");
    const taskId = `${namespace}:${key}`;
    const leaseId = createLeaseId();
    let confirmedAt = now();
    const claim = await store.claimPipelineCheckpoint(taskId, { namespace, key }, {
      leaseId, namespace, ownerType: "coordination", ownerId: key, leaseDurationMs: durationMs
    });
    if (!claim?.ok) return null;
    const controller = new AbortController();
    let released = false;
    let renewing = false;
    const period = Math.min(30000, Math.floor(durationMs / 3));
    const timer = scheduleInterval(async () => {
      if (released || controller.signal.aborted) return;
      const started = now();
      if (started - confirmedAt >= durationMs) {
        controller.abort(Object.assign(new Error("Coordination lease lost"), { code: "conflict" }));
        return;
      }
      if (renewing) return;
      renewing = true;
      try {
        const renewed = await store.renewPipelineCheckpoint(taskId, { leaseId, leaseDurationMs: durationMs });
        if (renewed?.ok) confirmedAt = started;
        else if (!released) controller.abort(Object.assign(new Error("Coordination lease lost"), { code: "conflict" }));
      } catch (error) {
        // A transport error permits a retry only inside the confirmed lease.
        if (!retryHeartbeat || now() + period >= confirmedAt + durationMs) {
          if (!released) controller.abort(Object.assign(new Error("Coordination lease lost", { cause: error }), { code: "conflict" }));
        }
      } finally { renewing = false; }
    }, period);
    async function release() {
      if (released) return;
      released = true;
      cancelInterval(timer);
      await store.releasePipelineCheckpoint(taskId, { leaseId, status: "waiting" });
    }
    release.signal = controller.signal;
    release.lease = { taskId, leaseId };
    return release;
  }
  return { acquire };
}
module.exports = { createPersistentCoordinationLease };
