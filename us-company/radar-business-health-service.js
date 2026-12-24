"use strict";
const { createDurableHealthAlertService } = require("../operations/durable-health-alert-service.js");
const { createPersistentCoordinationLease } = require("../shared/persistent-coordination-lease.js");

function createUsRadarLease(options) {
  return createPersistentCoordinationLease({
    ...options, namespace: "usRadarCoordination", durationMs: 5 * 60000, retryHeartbeat: true
  });
}

function createRadarCoordinationServices({ store, audit }) {
  const scanLease = store?.claimPipelineCheckpoint
    ? createUsRadarLease({ store }) : null;
  const businessHealth = createRadarBusinessHealthService({ store, coordination: scanLease });
  const healthAlerts = scanLease && store?.readPipelineCheckpoint && store?.writePipelineCheckpoint
    ? createDurableHealthAlertService({
      readState: async () => (await store.readPipelineCheckpoint("usRadarCoordination:health-alerts"))?.alerts || {},
      writeState: (alerts, lease) => store.writePipelineCheckpoint(lease.taskId, { alerts }, {
        leaseId: lease.leaseId, namespace: "usRadarCoordination", ownerType: "coordination", ownerId: "health-alerts", status: "running"
      }),
      acquireLease: () => scanLease.acquire("health-alerts"),
      deliver: (event) => audit.record("us_company.radar.discovery_health_alert", {
        fingerprint: event.fingerprint, event: event.event, alert: event.alert, attempt: event.attempt, channel: event.channel
      })
    }) : null;
  return { scanLease, businessHealth, healthAlerts };
}

function createRadarBusinessHealthService({ store, coordination, now = () => Date.now() }) {
  async function recordHeartbeat() {
    if (!coordination) return;
    const release = await coordination.acquire("worker-heartbeat");
    if (release) await release();
  }
  async function readHealth() {
    if (!store?.readLatestPipelineCheckpoint) return null;
    const states = await Promise.all(["worker-heartbeat", "scan", "generation", "health-alerts"].map(async (ownerId) => {
      const row = await store.readLatestPipelineCheckpoint({ namespace: "usRadarCoordination", ownerId });
      return { ownerId, lastSeenAt: row?.updated_at || "", active: Date.parse(row?.lease_expires_at) > now(),
        stale: !row || now() - Date.parse(row.updated_at) > 5 * 60000,
        ...(ownerId === "health-alerts" ? { channel: "audit", deliveries: Object.values(row?.data?.alerts || {}).map((item) => ({
          code: item.alert?.code, sourceId: item.alert?.sourceId || "", active: item.active,
          status: item.status, attempts: item.attempts, nextAttemptAt: item.nextAttemptAt,
          lastDeliveredAt: item.lastDeliveredAt || "", error: item.error || ""
        })) } : {}) };
    }));
    const result = Object.fromEntries(states.map(({ ownerId, ...state }) => [ownerId, state]));
    if (result.scan.active || result.generation.active) result["worker-heartbeat"].stale = false;
    return result;
  }
  return { recordHeartbeat, readHealth };
}
module.exports = { createUsRadarLease, createRadarBusinessHealthService, createRadarCoordinationServices };
