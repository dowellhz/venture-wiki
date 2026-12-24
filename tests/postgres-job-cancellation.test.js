const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresJobStore } = require("../storage/postgres/postgres-job-store.js");

test("postgres cancellation locks current rows and returns only successful cancellations", async () => {
  const writes = [];
  const queries = [];
  const client = { query: async (sql, params) => {
    queries.push(sql);
    if (/SELECT id, job_type, status/.test(sql)) return { rows: [
      { id: "claimed", job_type: "ingest-materials", status: "running", version: 2,
        lease_id: "lease_claimed", lease_expires_at: "2026-10-01T01:00:00.000Z", data: { id: "claimed", status: "queued" } },
      { id: "done", job_type: "ingest-materials", status: "completed", version: 3, data: { id: "done" } },
      { id: "cancel", job_type: "ingest-materials", status: "queued", version: 4,
        data: { id: "cancel", checkpoint: { draftId: "keep" } } },
      { id: "conflict", job_type: "ingest-materials", status: "queued", version: 5, data: { id: "conflict" } }
    ] };
    if (sql.includes("INSERT INTO wiki_jobs")) {
      writes.push(params);
      return { rows: params[0] === "cancel" ? [{ id: "cancel", status: "cancelled" }] : [] };
    }
    return { rows: [] };
  } };
  const store = createPostgresJobStore({ query: client.query, withClient: fn => fn(client) });
  const result = await store.cancelJobsByIds(["claimed", "done", "cancel", "conflict"], { expectedStatuses: ["queued"] });
  assert.deepEqual(result, { ok: true, changed: 1, cancelledIds: ["cancel"] });
  assert.match(queries.find(sql => /SELECT id, job_type, status/.test(sql)), /ORDER BY \(job_type = 'wiki-lint-remediation'\), id FOR UPDATE/);
  assert.deepEqual(writes.map(p => p[0]), ["cancel", "conflict"]);
  assert.equal(writes[0][20], 4);
  assert.equal(JSON.parse(writes[0][4]).draftId, "keep");
});

test("postgres running cancellation records the locked lease as terminal execution evidence", async () => {
  let writeParams;
  const client = { query: async (sql, params) => {
    if (/SELECT id, job_type, status/.test(sql)) return { rows: [{
      id: "running", job_type: "ingest-materials", status: "running", version: 8,
      lease_id: "lease_db", lease_expires_at: "2026-10-01T02:00:00.000Z",
      data: { id: "running", type: "ingest-materials", status: "running", leaseId: "stale_json" }
    }] };
    if (sql.includes("INSERT INTO wiki_jobs")) {
      writeParams = params;
      return { rows: [{ id: "running", status: "cancelled" }] };
    }
    return { rows: [] };
  } };
  const store = createPostgresJobStore({ query: client.query, withClient: fn => fn(client) });
  const result = await store.cancelJobsByIds(["running"], {
    expectedStatuses: ["running"], message: "operator cancelled"
  });
  assert.equal(result.changed, 1);
  const persisted = JSON.parse(writeParams[15]);
  assert.deepEqual(persisted.terminalExecution, {
    version: 1,
    jobId: "running",
    leaseId: "lease_db",
    leaseExpiresAt: "2026-10-01T02:00:00.000Z",
    terminalStatus: "cancelled",
    recordedAt: persisted.updatedAt
  });
  assert.equal(persisted.leaseId, "");
});

test("postgres cancellation rolls back and never returns success when persistence throws", async () => {
  const queries = [];
  const client = { query: async sql => {
    queries.push(sql);
    if (sql.startsWith("SELECT")) return { rows: [{ id: "a", job_type: "ingest-materials", status: "queued", version: 1, data: { id: "a" } }] };
    if (sql.includes("INSERT INTO wiki_jobs")) throw new Error("write failed");
    return { rows: [] };
  } };
  const store = createPostgresJobStore({ query: client.query, withClient: fn => fn(client) });
  await assert.rejects(store.cancelJobsByIds(["a"]), /write failed/);
  assert.ok(queries.includes("ROLLBACK"));
});
