"use strict";
const { Result } = require("../../../shared/result.js");
const { materialIndexSourceVersion } = require("../../../ingest/material/material-index-source-version.js");

// Caller holds the execution lock; source lock remains held through vector COMMIT.
async function lockMaterialIndexSource(client, sourceId, expectedVersion, executionLease) {
  if (expectedVersion === undefined) return Result.ok({ fenced: false });
  if (!sourceId || !/^[a-f0-9]{64}$/.test(expectedVersion)) return changed("索引来源版本缺失或无效");
  if (executionLease) {
    const job = (await client.query("SELECT job_type, payload FROM wiki_jobs WHERE id=$1", [executionLease.jobId])).rows?.[0];
    if (job?.job_type !== "material-vector-index" || job.payload?.sourceId !== sourceId) return changed("索引任务目标不匹配");
  }
  const source = (await client.query("SELECT data FROM wiki_sources_core WHERE id=$1 FOR SHARE", [sourceId])).rows?.[0]?.data;
  if (!source || source.id !== sourceId || materialIndexSourceVersion(source) !== expectedVersion) {
    return changed("索引依赖的来源已变化或删除");
  }
  return Result.ok({ fenced: true });
}
function changed(error) { return Result.fail(error, { code: "INDEX_STATE_SOURCE_CHANGED" }); }
module.exports = { lockMaterialIndexSource };
