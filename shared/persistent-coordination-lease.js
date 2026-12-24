"use strict";
const { randomUUID } = require("node:crypto");

function createPersistentCoordinationLease({ store, namespace, durationMs = 90000,
  scheduleInterval = setInterval, cancelInterval = clearInterval, createLeaseId = randomUUID }) {
  async function acquire(key) {
    if (!store?.claimPipelineCheckpoint || !store?.renewPipelineCheckpoint) throw new TypeError("Persistent lease store required");
    const taskId = `${namespace}:${key}`;
    const leaseId = createLeaseId();
    const claim = await store.claimPipelineCheckpoint(taskId, { namespace, key }, {
      leaseId, namespace, ownerType: "coordination", ownerId: key, leaseDurationMs: durationMs
    });
    if (!claim?.ok) return null;
    const controller = new AbortController();
    let released = false;
    let renewing = false;
    const timer = scheduleInterval(async () => {
      if (released || renewing) return;
      renewing = true;
      try {
        const renewed = await store.renewPipelineCheckpoint(taskId, { leaseId, leaseDurationMs: durationMs });
        if (!renewed?.ok && !released) controller.abort(Object.assign(new Error("Coordination lease lost"), { code: "conflict" }));
      } catch (error) {
        if (!released) controller.abort(Object.assign(new Error(error?.message || "Lease renewal failed"), { code: "conflict" }));
      } finally { renewing = false; }
    }, Math.floor(durationMs / 3));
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
