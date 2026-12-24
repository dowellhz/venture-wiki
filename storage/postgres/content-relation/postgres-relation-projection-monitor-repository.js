"use strict";
const { mapTaskRow: mapProjectionTask } = require("./postgres-relation-projection-task-lifecycle-repository.js");

function createPostgresRelationProjectionMonitorRepository({ postgresWikiStore } = {}) {
  async function readProjectionTaskSnapshot() {
    const result = await postgresWikiStore.query(`
      SELECT status, projector_key, COUNT(*)::int AS total, MAX(updated_at) AS latest_at
      FROM content_relation_projection_tasks
      GROUP BY status, projector_key
      ORDER BY projector_key, status
    `);
    const summary = {
      pending: 0,
      running: 0,
      failed: 0,
      deadLetter: 0,
      completed: 0,
      byProjector: {}
    };
    for (const row of result.rows || []) appendTaskCount(summary, row);
    return summary;
  }

  async function readProjectionRunSnapshot() {
    const result = await postgresWikiStore.query(`
      SELECT status, projector_key, COUNT(*)::int AS total, MAX(updated_at) AS latest_at
      FROM content_relation_projection_runs
      GROUP BY status, projector_key
      ORDER BY projector_key, status
    `);
    const summary = {
      completed: 0,
      deferred: 0,
      failed: 0,
      byProjector: {}
    };
    for (const row of result.rows || []) appendRunCount(summary, row);
    return summary;
  }

  async function readRecentProjectionTasks({ limit = 80 } = {}) {
    const result = await postgresWikiStore.query(`
      SELECT
        id, owner_type, owner_id, projector_key, source_revision, status,
        attempts, next_attempt_at, lease_expires_at, execution_deadline, error, data - 'modelCheckpoints' - 'localModelBudget' AS data, created_at, updated_at
      FROM content_relation_projection_tasks
      ORDER BY
        CASE status
          WHEN 'running' THEN 0
          WHEN 'pending' THEN 1
          WHEN 'failed' THEN 2
          WHEN 'dead_letter' THEN 3
          ELSE 4
        END,
        updated_at DESC,
        id
      LIMIT $1
    `, [Math.max(1, Math.min(Number(limit || 80), 200))]);
    return (result.rows || []).map(mapProjectionTask);
  }

  return {
    readProjectionRunSnapshot,
    readProjectionTaskSnapshot,
    readRecentProjectionTasks
  };
}

function appendTaskCount(summary, row = {}) {
  const status = {
    pending: "pending",
    running: "running",
    failed: "failed",
    dead_letter: "deadLetter",
    completed: "completed"
  }[row.status] || row.status || "unknown";
  const count = Number(row.total || 0);
  if (Object.prototype.hasOwnProperty.call(summary, status)) summary[status] += count;
  const projectorKey = row.projector_key || "unknown";
  summary.byProjector[projectorKey] ||= {};
  summary.byProjector[projectorKey][status] = count;
}

function appendRunCount(summary, row = {}) {
  const status = String(row.status || "unknown");
  const count = Number(row.total || 0);
  if (Object.prototype.hasOwnProperty.call(summary, status)) summary[status] += count;
  const projectorKey = row.projector_key || "unknown";
  summary.byProjector[projectorKey] ||= {};
  summary.byProjector[projectorKey][status] = count;
  const latestAt = normalizeTimestamp(row.latest_at);
  const previous = summary.byProjector[projectorKey].latestAt || "";
  if (latestAt && (!previous || Date.parse(latestAt) >= Date.parse(previous))) {
    summary.byProjector[projectorKey].latestAt = latestAt;
  }
}

function normalizeTimestamp(value) {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

module.exports = {
  createPostgresRelationProjectionMonitorRepository,
  mapProjectionTask
};
