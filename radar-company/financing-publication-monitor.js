"use strict";

const { createDurableHealthAlertService } = require("../operations/durable-health-alert-service.js");
const { createPersistentCoordinationLease } = require("../shared/persistent-coordination-lease.js");
const { publicationAlerts } = require("../shared/radar-publication-health.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

function createFinancingPublicationMonitor({ store, appendAuditEvent }) {
  const audit = createAuditRecorder(appendAuditEvent);
  const namespace = "financingRadarCoordination";
  const ownerId = "publication-health";
  const coordination = createPersistentCoordinationLease({ store, namespace });
  const alerts = createDurableHealthAlertService({
    acquireLease: () => coordination.acquire(ownerId),
    readState: async () => (await store.readPipelineCheckpoint(namespace + ":" + ownerId))?.alerts || {},
    writeState: (state, lease) => store.writePipelineCheckpoint(lease.taskId, { alerts: state }, {
      leaseId: lease.leaseId, namespace, ownerType: "coordination", ownerId, status: "running"
    }),
    deliver: ({ fingerprint, event, alert, attempt, channel }) =>
      audit.record("financing.radar.publication_health_alert", { fingerprint, event, alert, attempt, channel })
  });
  return async function observe() {
    const { financingRadarMetrics } = await store.readFinancingRadarStatusState({ candidateLimit: 1, runLimit: 1 });
    if (!financingRadarMetrics?.publications) return;
    return alerts.reconcile(publicationAlerts(financingRadarMetrics.publications, "中文"));
  };
}
module.exports = { createFinancingPublicationMonitor };
