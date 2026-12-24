"use strict";
const { FACT_REVIEW_DESIGN_VERSION } = require("../../../quality/wiki-lint-fact-review-contract.js");
const { createHash } = require("node:crypto");
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { stableSerialize } = require("../../../shared/derived-artifact-model.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");
const { normalizeReviewItem, validateReviewCoverage } = require("../../../quality/wiki-lint-ai-review-service.js");
const { semanticScopeRevision, projectSemanticFindingReviews } = require("../../../quality/wiki-lint-semantic-review-projection.js");
const { semanticFindingPredicate, readSemanticReviewFindings, writeSemanticReviewFindings, validateSemanticFindingRows } = require("./postgres-semantic-review-findings.js");
const NAMESPACE = "wiki-lint-fact-audit-result-v1";
const revisionOf = value => createHash("sha256").update(stableSerialize(value)).digest("hex");

function createPostgresFactAuditStore({ withClient, retentionMs = 30 * 86400000 }) {
  if (!Number.isSafeInteger(retentionMs) || retentionMs <= 0) throw new TypeError("Fact audit retention must be a positive integer");
  async function readFactAuditResult(jobId) {
    return withClient(async client => {
      const row = (await client.query("SELECT namespace,owner_type,owner_id,status,design_version,input_revision,data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`${NAMESPACE}:${jobId}`])).rows?.[0];
      if (!row) return null;
      if (row.namespace !== NAMESPACE || row.owner_type !== "entry" || row.status !== "completed" || row.design_version !== "1"
        || row.data?.jobId !== jobId || row.owner_id !== row.data?.entryId || row.input_revision !== row.data?.inputRevision) {
        throw Object.assign(new Error("事实审计完成记录元数据不一致"), { code: "FACT_AUDIT_RESULT_CONFLICT" });
      }
      return row.data;
    });
  }

  async function readFactAuditSnapshot(entryId) {
    return withClient(async client => {
      // One statement gives the entry and its sources the same MVCC snapshot.
      const result = await client.query(`SELECT entry.data AS entry,
        COALESCE((SELECT jsonb_agg(source.data ORDER BY source.id) FROM wiki_sources_core source
          WHERE source.id IN (SELECT jsonb_array_elements_text(COALESCE(entry.data->'sourceIds','[]'::jsonb)))), '[]'::jsonb) AS sources,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id',target.id,'data',target.data) ORDER BY target.id COLLATE "C") FROM
          (SELECT finding.id,finding.data FROM wiki_lint_findings finding WHERE ${semanticFindingPredicate()}
            ORDER BY finding.id COLLATE "C" LIMIT 51) target),'[]'::jsonb) AS semantic_finding_rows
        FROM wiki_entries entry WHERE entry.id=$1`, [entryId]);
      const snapshot = result.rows?.[0] || null;
      if (snapshot?.semantic_finding_rows) {
        snapshot.findings = validateSemanticFindingRows(snapshot.semantic_finding_rows, entryId);
        delete snapshot.semantic_finding_rows;
      }
      if (snapshot && !snapshot.findings?.length) delete snapshot.findings;
      return snapshot;
    });
  }
  async function persistFactAuditReview({ expectedSnapshot, reviews, finding, executionLease, jobId } = {}) {
    const entryId = expectedSnapshot?.entry?.id;
    if (!entryId || !jobId || executionLease?.jobId !== jobId || !executionLease?.leaseId
      || !Array.isArray(reviews) || reviews.length !== 1 || reviews[0]?.entryId !== entryId
      || Buffer.byteLength(JSON.stringify(reviews), "utf8") > 262144) return conflict("事实审计输入或执行身份不完整");
    if (finding && (finding.targetId !== entryId || finding.targetType !== "entry" || finding.category !== "cross_page_contradiction"
      || !finding.id?.startsWith("lint_fact_audit_") || finding.detail?.auditProjection?.jobId !== jobId)) return conflict("事实审计发现身份不符");
    let reviewInput;
    try { reviewInput = normalizeReviewItem(expectedSnapshot); validateReviewCoverage(reviews, [reviewInput]); }
    catch (error) { return conflict(error.message, "FACT_AUDIT_REVIEW_INVALID"); }
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      const owned = await lockJobExecutionWithClient(tx, executionLease);
      if (!owned.ok) return owned;
      const job = (await tx.query("SELECT job_type, payload, clock_timestamp() AS now FROM wiki_jobs WHERE id=$1", [jobId])).rows?.[0];
      const deadline = Date.parse(job?.payload?.retryDeadline || "");
      if (job?.job_type !== "wiki-lint-fact-audit" || job.payload.entryId !== entryId || !Number.isFinite(deadline)) {
        return conflict("事实审计持久化任务身份或时限不符");
      }
      if (deadline <= new Date(job.now).getTime()) return conflict("事实审计时限已耗尽", "FACT_AUDIT_DEADLINE_EXCEEDED");
      const entry = (await tx.query("SELECT data FROM wiki_entries WHERE id=$1 FOR SHARE", [entryId])).rows?.[0]?.data;
      if (!entry || entry.type !== "公司" || entry.status !== "已发布") return conflict("事实审计条目已删除或不再发布");
      const sources = (await tx.query("SELECT data FROM wiki_sources_core WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE",
        [entry.sourceIds || []])).rows.map(row => row.data);
      const snapshot = { entry, sources };
      if (revisionOf(snapshot) !== revisionOf({ entry: expectedSnapshot.entry, sources: expectedSnapshot.sources })) return conflict("事实审计输入已变化", "FACT_AUDIT_INPUT_CONFLICT");
      const findings = await readSemanticReviewFindings(tx, entryId, { lock: true });
      if (semanticScopeRevision(findings) !== semanticScopeRevision(expectedSnapshot.findings || [])) {
        return conflict("语义复检原问题已变化", "FACT_AUDIT_INPUT_CONFLICT");
      }
      const inputRevision = revisionOf(snapshot);
      const projectedFindings = projectSemanticFindingReviews(findings, reviews[0].findingReviews || [],
        { jobId, inputRevision, at: new Date(job.now).toISOString() });
      const semanticRevision = semanticScopeRevision(projectedFindings.filter(value => value.status === "open" && value.detail.remediationApplied.requiresReaudit));
      const record = { version: 1, reviewDesignVersion: FACT_REVIEW_DESIGN_VERSION, jobId, entryId, inputRevision, sourceIds: sources.map(source => source.id), reviews, semanticRevision,
        ...(findings.length ? { reviewInput } : {}) };
      const key = `${NAMESPACE}:${jobId}`;
      const saved = await tx.query(`INSERT INTO wiki_pipeline_stage_checkpoints
        (task_id,namespace,owner_type,owner_id,status,input_revision,design_version,data,expires_at)
        VALUES ($1,$2,'entry',$3,'completed',$4,'1',$5::jsonb,clock_timestamp()+($6::bigint * interval '1 millisecond'))
        ON CONFLICT (task_id) DO NOTHING RETURNING task_id`, [key,NAMESPACE,entryId,inputRevision,JSON.stringify(record),retentionMs]);
      if (!saved.rows?.length) {
        const existing = (await tx.query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1 FOR UPDATE", [key])).rows?.[0]?.data;
        if (stableSerialize(existing) !== stableSerialize(record)) return rollback(conflict("完成的事实审计结果不能被覆盖", "FACT_AUDIT_RESULT_CONFLICT"));
      }
      if (finding) {
        const data = { ...finding, detail: { ...finding.detail, auditProjection: { ...finding.detail.auditProjection, inputRevision } } };
        await tx.query(`INSERT INTO wiki_lint_findings
          (id,status,severity,category,target_type,target_id,fingerprint,updated_at,data)
          VALUES ($1,$2,$3,$4,'entry',$5,$6,clock_timestamp(),$7::jsonb)
          ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status,severity=EXCLUDED.severity,
            fingerprint=EXCLUDED.fingerprint,updated_at=EXCLUDED.updated_at,data=EXCLUDED.data
          WHERE wiki_lint_findings.data #>> '{detail,auditProjection,jobId}' IS DISTINCT FROM $8
            AND (EXCLUDED.status='resolved' OR wiki_lint_findings.status NOT IN ('wontfix','awaiting_review')
              OR wiki_lint_findings.data #>> '{detail,auditProjection,inputRevision}' IS DISTINCT FROM $9)`,
        [data.id,data.status,data.severity,data.category,entryId,data.fingerprint,JSON.stringify(data),jobId,inputRevision]);
      }
      await writeSemanticReviewFindings(tx, projectedFindings);
      // Recheck after every lock and the result write, rolling back a late result.
      const stillOwned = await lockJobExecutionWithClient(tx, executionLease);
      if (!stillOwned.ok) return rollback(stillOwned);
      const inTime = await tx.query("SELECT clock_timestamp() < to_timestamp($1::double precision / 1000) AS valid", [deadline]);
      if (!inTime.rows?.[0]?.valid) return rollback(conflict("事实审计时限已耗尽", "FACT_AUDIT_DEADLINE_EXCEEDED"));
      return Result.ok({ record, duplicate: !saved.rows?.length });
    }));
  }
  async function readFactAuditRouting(entryIds = []) {
    if (!Array.isArray(entryIds) || entryIds.length > 100 || entryIds.some(id => typeof id !== "string" || !id)) throw new TypeError("Invalid audit routing page");
    return withClient(async client => (await client.query(`SELECT entry.id AS "entryId", ${provenanceSql("entry")} ||
      jsonb_build_object('sourceIds',COALESCE(entry.data->'sourceIds','[]'::jsonb)) AS entry,
      EXISTS (SELECT 1 FROM wiki_financing_radar_candidates candidate WHERE candidate.data->>'autoIngestEntryId'=entry.id) AS linked,
      COALESCE((SELECT jsonb_agg(${provenanceSql("source")} ORDER BY source.id) FROM wiki_sources_core source
        WHERE source.id IN (SELECT jsonb_array_elements_text(COALESCE(entry.data->'sourceIds','[]'::jsonb)))),'[]'::jsonb) AS sources
      FROM wiki_entries entry WHERE entry.id=ANY($1::text[]) AND entry.data->>'type'='公司' AND entry.data->>'status'='已发布'`, [entryIds])).rows);
  }
  return { readFactAuditResult, readFactAuditRouting, readFactAuditSnapshot, persistFactAuditReview };
}
function provenanceSql(alias) {
  const fields = ["qualityProfile", "uploader", "channel", "sourceType", "jobOrigin", "origin", "jobId", "title", "path"];
  return `jsonb_build_object('id',${alias}.id,${fields.map(field => `'${field}',${alias}.data->'${field}'`).join(",")})`;
}
function conflict(error, code = "FACT_AUDIT_EXECUTION_CONFLICT") { return Result.fail(error, { code, retryable: false }); }
module.exports = { createPostgresFactAuditStore, NAMESPACE };
