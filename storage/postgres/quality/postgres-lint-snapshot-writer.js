"use strict";
const { stableSerialize } = require("../../../shared/derived-artifact-model.js");

function captureLintSnapshot(state = {}) {
  return structuredClone({ version: 1, findings: state.lintFindings || [], executions: state.lintExecutions || [] });
}

// A scan's omitted rows are not deletion commands. Retention must use its own
// eligibility checks; especially do not prune a newer worker's visible outcome.
async function writeLintSnapshotRows(client, state, { dateOrNull } = {}) {
  const snapshot = state.lintSnapshot;
  if (snapshot !== undefined && (snapshot?.version !== 1 || !Array.isArray(snapshot.findings) || !Array.isArray(snapshot.executions))) {
    throw conflict("Invalid lint snapshot");
  }
  for (const [kind, rows, before] of [
    ["findings", state.lintFindings || [], snapshot?.findings || []],
    ["executions", state.lintExecutions || [], snapshot?.executions || []]
  ]) {
    const baseline = indexRows(before);
    const next = indexRows(rows);
    for (const id of [...next.keys()].sort()) {
      if (kind === "findings" && id.startsWith("lint_fact_audit_")) continue;
      const value = next.get(id);
      const expected = baseline.get(id);
      if (expected && stableSerialize(value) === stableSerialize(expected)) continue;
      const spec = rowSpec(kind, value, dateOrNull);
      const table = `wiki_lint_${kind}`;
      const params = [...spec.values, JSON.stringify(value)];
      let written;
      if (expected) {
        params.push(JSON.stringify(expected));
        const assignments = spec.columns.slice(1).map((column, index) => `${column}=$${index + 2}`);
        assignments.push(`data=$${params.length - 1}::jsonb`);
        written = await client.query(`UPDATE ${table} SET ${assignments.join(",")} WHERE id=$1 AND data=$${params.length}::jsonb RETURNING id`, params);
      } else {
        const placeholders = spec.columns.map((_, index) => `$${index + 1}`);
        written = await client.query(`INSERT INTO ${table} (${spec.columns.join(",")},data)
          VALUES (${placeholders.join(",")},$${params.length}::jsonb) ON CONFLICT (id) DO NOTHING RETURNING id`, params);
      }
      if (written.rows?.length === 1) continue;
      const current = (await client.query(`SELECT data FROM ${table} WHERE id=$1`, [id])).rows?.[0]?.data;
      // A lost acknowledgement may be retried, but never recreate a deleted row.
      if (!current || stableSerialize(current) !== stableSerialize(value)) throw conflict(`Lint ${kind} changed: ${id}`);
    }
  }
}

function indexRows(rows) {
  const result = new Map();
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id || result.has(row.id)) throw conflict("Invalid or duplicate lint row identity");
    result.set(row.id, row);
  }
  return result;
}
function rowSpec(kind, value, dateOrNull) {
  if (kind === "findings") return {
    columns: ["id", "status", "severity", "category", "target_type", "target_id", "fingerprint", "updated_at"],
    values: [value.id, value.status || "", value.severity || "", value.category || "", value.targetType || "", value.targetId || "",
      value.fingerprint || "", dateOrNull(value.updatedAt || value.createdAt) || new Date()]
  };
  return {
    columns: ["id", "status", "category", "target_id", "started_at", "finished_at"],
    values: [value.id, value.status || "", value.category || "", value.targetId || "", dateOrNull(value.startedAt), dateOrNull(value.finishedAt)]
  };
}
function conflict(message) {
  return Object.assign(new Error(message), { code: "LINT_SNAPSHOT_CONFLICT", retryable: true });
}
module.exports = { captureLintSnapshot, writeLintSnapshotRows };
