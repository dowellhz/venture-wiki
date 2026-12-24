"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");

function createPostgresRadarScanArtifactStore({ withClient }) {
  async function saveRadarScanArtifact(execution, { revision, artifact, stage = "" } = {}) {
    if (!execution?.jobId || !execution?.leaseId || !/^[a-f0-9]{64}$/.test(revision || "") || !artifact) return conflict();
    if (stage && !["search", "extraction", "rss", "search-unit"].includes(stage)) return conflict();
    if (stage === "search-unit" && Buffer.byteLength(JSON.stringify(artifact), "utf8") > 262144) return conflict();
    const field = stage ? "radarScanStageArtifacts" : "radarScanArtifacts";
    const key = stage ? `${stage}:${revision}` : revision;
    return withClient(client => withTransaction(client, async tx => {
      const owned = await lockJobExecutionWithClient(tx, execution);
      if (!owned.ok) return owned;
      const read = await tx.query(`SELECT checkpoint, checkpoint->$4::text->$2::text = $3::jsonb AS same
        FROM wiki_jobs WHERE id=$1 AND job_type='financing-radar-scan'`, [execution.jobId, key, JSON.stringify(artifact), field]);
      if (!read.rows?.length) return conflict();
      if ((!stage || stage === "search") && artifact.executionAttempt !== undefined
        && artifact.executionAttempt !== (read.rows[0].checkpoint?.scanExecution?.attempts ?? 0)) return conflict();
      const history = read.rows[0].checkpoint?.[field] || {};
      if (Object.hasOwn(history, key)) return read.rows[0].same ? Result.ok({ artifact: history[key], duplicate: true }) : conflict();
      const limit = stage === "search-unit" ? 128 : 3;
      if (typeof history !== "object" || Array.isArray(history) || Object.keys(history).filter(item => !stage || item.startsWith(`${stage}:`)).length >= limit) return conflict();
      const result = await tx.query(`UPDATE wiki_jobs SET
        checkpoint=COALESCE(checkpoint, '{}'::jsonb) || jsonb_build_object($5::text,
          COALESCE(checkpoint->$5::text, '{}'::jsonb) || jsonb_build_object($3::text, $4::jsonb)),
        data=COALESCE(data, '{}'::jsonb) || jsonb_build_object('version', version+1, 'updatedAt', clock_timestamp()::text, 'checkpoint',
          COALESCE(checkpoint, '{}'::jsonb) || jsonb_build_object($5::text,
            COALESCE(checkpoint->$5::text, '{}'::jsonb) || jsonb_build_object($3::text, $4::jsonb))),
        version=version+1, updated_at=clock_timestamp()
        WHERE id=$1 AND lease_id=$2 AND status='running' AND lease_expires_at > clock_timestamp()
        RETURNING checkpoint`, [execution.jobId, execution.leaseId, key, JSON.stringify(artifact), field]);
      return result.rows?.length ? Result.ok({ artifact, duplicate: false }) : conflict();
    }));
  }
  return { saveRadarScanArtifact };
}
function conflict() { return Result.fail("扫描阶段产物写入冲突或版本数量达到上限", { code: "RADAR_SCAN_ARTIFACT_CONFLICT", retryable: false }); }
module.exports = { createPostgresRadarScanArtifactStore };
