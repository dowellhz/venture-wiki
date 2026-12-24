"use strict";

function createDurablePipelineStore() {
  const records = new Map();
  return {
    records,
    readPipelineCheckpoint: async (id) => structuredClone(records.get(id)?.data || null),
    readLatestPipelineCheckpoint: async ({ namespace, ownerId }) => {
      const row = [...records.values()].reverse().find((item) => item.namespace === namespace && item.ownerId === ownerId);
      return row ? structuredClone(row) : null;
    },
    claimPipelineCheckpoint: async (id, data, meta) => {
      let row = records.get(id);
      if (row?.status === "completed" || row?.leaseId) return null;
      row ||= { data: structuredClone(data), namespace: meta.namespace, ownerId: meta.ownerId, revision: 0 };
      Object.assign(row, { leaseId: meta.leaseId, status: "running", revision: row.revision + 1 });
      records.set(id, row);
      return { ok: true, checkpoint: structuredClone(row.data), revision: row.revision };
    },
    writePipelineCheckpoint: async (id, data, meta) => {
      const row = records.get(id);
      if (!row || row.leaseId !== meta.leaseId || row.status === "completed"
        || (meta.expectedRevision !== undefined && meta.expectedRevision !== row.revision)) return { ok: false, conflict: true };
      Object.assign(row, { data: { ...structuredClone(data), effectResults: row.data.effectResults || {} }, status: meta.status, revision: row.revision + 1 });
      return { ok: true, revision: row.revision };
    },
    renewPipelineCheckpoint: async (id, meta) => ({ ok: records.get(id)?.leaseId === meta.leaseId }),
    releasePipelineCheckpoint: async (id, meta) => {
      const row = records.get(id);
      if (!row || row.leaseId !== meta.leaseId || (row.status === "completed" && meta.status !== "completed")) return false;
      Object.assign(row, { leaseId: "", status: meta.status });
      return true;
    }
  };
}

module.exports = { createDurablePipelineStore };
