"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresRadarScanQueueStore({ withClient, ensureSchema, mapJobRow }) {
  async function enqueueRadarScanJob(job) {
    if (!job?.id || job.type !== "financing-radar-scan" || job.status !== "queued") {
      return Result.fail("Invalid radar scan job", { code: "RADAR_SCAN_INVALID_JOB" });
    }
    await ensureSchema?.();
    return withClient(client => withTransaction(client, async tx => {
      // Every scan producer shares this transaction lock, including the empty-queue case.
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["financing-radar-scan-enqueue-v1"]);
      const active = await tx.query(`SELECT * FROM wiki_jobs
        WHERE job_type='financing-radar-scan' AND status IN ('queued', 'running')
        ORDER BY updated_at, id LIMIT 1 FOR UPDATE`);
      if (active.rows?.length) return Result.ok({ job: mapJobRow(active.rows[0]), duplicate: true });
      const data = { ...job, status: "queued", version: 0 };
      const inserted = await tx.query(`INSERT INTO wiki_jobs
        (id, job_type, status, payload, checkpoint, progress, data, version, updated_at)
        VALUES ($1, 'financing-radar-scan', 'queued', $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, 0, clock_timestamp())
        ON CONFLICT (id) DO NOTHING RETURNING *`,
      [job.id, JSON.stringify(job.payload || {}), JSON.stringify(job.checkpoint || {}),
        JSON.stringify(job.progress || {}), JSON.stringify(data)]);
      return inserted.rows?.length ? Result.ok({ job: mapJobRow(inserted.rows[0]), duplicate: false })
        : Result.fail("Radar scan job identity already exists", { code: "RADAR_SCAN_ID_CONFLICT", retryable: false });
    }));
  }
  return { enqueueRadarScanJob };
}
module.exports = { createPostgresRadarScanQueueStore };
