"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { assertPipelineLeaseWithQuery, recordPipelineEffectWithQuery } = require("../knowledge-operations/postgres-pipeline-checkpoint-store.js");

function createPostgresUsCompanySourceSupplementStore({
  withClient,
  stableHash,
  dateOrNull,
  upsertUsCompanyRecordWithQuery
} = {}) {
  async function commitUsCompanySourceSupplement({ company = {}, sources = [], version = {}, meta = {} } = {}) {
    const companyId = String(company.id || meta.companyId || "").trim();
    if (!companyId) return Result.fail("US company required");
    return withClient((client) => withTransaction(client, async (tx) => {
      const effects = await assertPipelineLeaseWithQuery(tx.query.bind(tx), meta.pipelineLease);
      if (effects?.persisted) return Result.ok({ companyId, reused: true });
      // Serialize version allocation and reject rebuilding over a newer company snapshot.
      const locked = await tx.query("SELECT updated_at FROM wiki_us_companies WHERE id = $1 FOR UPDATE", [companyId]);
      if (meta.expectedUpdatedAt && (!locked.rows?.[0]
        || Date.parse(locked.rows[0].updated_at) !== Date.parse(meta.expectedUpdatedAt))) {
        return Result.fail("公司已被其他任务更新；保留本次草稿，请基于最新版本重试", { code: "company_version_conflict" });
      }
      await upsertUsCompanyRecordWithQuery(tx.query.bind(tx), companyId, company, meta, { dateOrNull });
      for (const source of Array.isArray(sources) ? sources : []) {
        await tx.query(`
          INSERT INTO wiki_us_company_sources (id, company_id, title, url, source_type, content_hash, data, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
          ON CONFLICT (id) DO UPDATE SET
            title = EXCLUDED.title,
            url = EXCLUDED.url,
            source_type = EXCLUDED.source_type,
            content_hash = EXCLUDED.content_hash,
            data = EXCLUDED.data
        `, [
          source.id,
          companyId,
          source.title || "",
          source.url || source.sourceUrl || "",
          source.sourceType || source.type || "",
          stableHash(source),
          JSON.stringify({ ...source, companyId }),
          dateOrNull(source.createdAt) || new Date().toISOString()
        ]);
      }
      const current = await tx.query("SELECT COALESCE(MAX(version_no), 0)::int AS max_version FROM wiki_us_company_versions WHERE company_id = $1", [companyId]);
      const versionNo = Number(current?.rows?.[0]?.max_version || 0) + 1;
      const versionId = `${companyId}:version_${versionNo}_${Date.now().toString(36)}`;
      await tx.query(`
        INSERT INTO wiki_us_company_versions (id, company_id, version_no, snapshot, diff, reason, actor, source, created_at)
        VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9)
      `, [
        versionId,
        companyId,
        versionNo,
        JSON.stringify(version.snapshot || {}),
        JSON.stringify(null),
        version.reason || "",
        version.actor || "",
        version.source || "manual_source_supplement",
        dateOrNull(version.createdAt) || new Date().toISOString()
      ]);
      if (meta.pipelineEffect) await recordPipelineEffectWithQuery(tx.query.bind(tx), meta.pipelineLease,
        "persisted", meta.pipelineEffect.result);
      return { ok: true, companyId, sources: sources.length, versionId, versionNo };
    }));
  }

  return { commitUsCompanySourceSupplement };
}

module.exports = { createPostgresUsCompanySourceSupplementStore };
