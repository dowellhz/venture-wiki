const { readVectorIndexRevision } = require("./postgres-vector-index-revision.js");
const { Result } = require("../../shared/result.js");
const { getRuntimeEnvValue } = require("../../shared/runtime-config.js");
const {
  buildDocumentId,
  buildChunkId,
  stableHash,
  estimateTokens
} = require("../../shared/vector-document-utils.js");
const { buildPostgresPoolOptions } = require("./postgres-pool-config.js");
const {
  createPostgresVectorDocumentRepository
} = require("./postgres-vector-document-repository.js");
const {
  createPostgresSchemaReadinessService
} = require("./migrations/postgres-schema-readiness-service.js");

function createPostgresVectorStore({
  databaseUrl = "",
  appendAuditEvent = async () => {},
  createPool = null,
  createSchemaReadinessService = createPostgresSchemaReadinessService
} = {}) {
  let poolPromise = null;
  let poolDatabaseUrl = "";
  let initialized = false;

  async function getPool() {
    const currentDatabaseUrl = databaseUrl || getRuntimeEnvValue("DATABASE_URL") || "";
    if (!currentDatabaseUrl) return null;
    if (poolPromise && poolDatabaseUrl !== currentDatabaseUrl) {
      const oldPool = await poolPromise;
      await oldPool?.end?.().catch(() => {});
      poolPromise = null;
      initialized = false;
    }
    if (!poolPromise) {
      poolDatabaseUrl = currentDatabaseUrl;
      poolPromise = Promise.resolve().then(() => {
        const options = buildPostgresPoolOptions({
          connectionString: currentDatabaseUrl,
          maxEnv: "POSTGRES_VECTOR_POOL_MAX",
          defaultMax: 2
        });
        if (typeof createPool === "function") return createPool(options);
        let pg;
        try {
          pg = require("pg");
        } catch {
          return null;
        }
        return new pg.Pool(options);
      });
    }
    return poolPromise;
  }

  async function ensureSchema() {
    const pool = await getPool();
    if (!pool || initialized) return Boolean(pool);
    const readiness = await createSchemaReadinessService({
      query: pool.query.bind(pool)
    }).check();
    if (!readiness.ok) {
      throw new Error(
        `${readiness.error}. Run "npm run postgres:migrate:apply" before using the vector store.`
      );
    }
    initialized = true;
    return true;
  }

  const documentRepository = createPostgresVectorDocumentRepository({
    getPool,
    ensureSchema,
    appendAuditEvent,
    estimateTokens,
    vectorLiteral
  });

  async function readIndexRevision(options = {}) {
    options.signal?.throwIfAborted();
    const pool = await getPool();
    if (!pool) return null;
    await ensureSchema();
    return readVectorIndexRevision(pool, options);
  }

  async function upsertDocument(input) {
    return documentRepository.reconcileDocument(input);
  }

  async function search({ companyName = "", sourceIds = [], queryEmbedding, embeddingModel = "", limit = 16 }) {
    if (!embeddingModel) throw new Error("Vector search requires embedding model identity");
    const pool = await getPool();
    if (!pool || !queryEmbedding?.length) return [];
    await ensureSchema();
    const scopedSourceIds = Array.from(new Set((sourceIds || []).map((id) => String(id || "").trim()).filter(Boolean)));
    if (queryEmbedding.length === 1024) {
      const result = await pool.query(`
        SELECT id, document_id, source_id, company_name, chunk_index, trust_priority,
               content, metadata, 1 - (embedding <=> $1::vector) AS score
        FROM wiki_chunks
        WHERE embedding IS NOT NULL
          AND embedding_model = $5
          AND ($2 = '' OR company_name = $2)
          AND ($3::text[] IS NULL OR source_id = ANY($3::text[]))
        ORDER BY embedding <=> $1::vector
        LIMIT $4
      `, [vectorLiteral(queryEmbedding), companyName, scopedSourceIds.length ? scopedSourceIds : null, limit, embeddingModel]);
      return result.rows;
    }
    const result = await readDiverseFallbackCandidates(pool, {
      companyName,
      sourceIds: scopedSourceIds,
      embeddingDim: queryEmbedding.length,
      embeddingModel,
      limit
    });
    return result.rows
      .map((row) => ({ ...row, score: cosine(queryEmbedding, row.embedding_json || []) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  async function deleteBySourceIds(sourceIds = []) {
    return documentRepository.deleteBySourceIdsIfUnreferenced(sourceIds);
  }

  async function deleteUnlinkedCompanySources(companyName = "", linkedSourceIds = []) {
    const company = String(companyName || "").trim();
    if (!company) return { ok: true, deletedDocuments: 0, reason: "missing-company" };
    const linkedIds = Array.from(new Set((linkedSourceIds || []).map((id) => String(id || "").trim()).filter(Boolean)));
    const pool = await getPool();
    if (!pool) return { ok: false, skipped: true, reason: "postgres-disabled" };
    try {
      await ensureSchema();
      const result = await pool.query(`
        SELECT DISTINCT source_id
        FROM wiki_documents
        WHERE company_name = $1
          AND NOT (source_id = ANY($2::text[]))
      `, [company, linkedIds]);
      return documentRepository.deleteBySourceIdsIfUnreferenced(
        (result.rows || []).map((row) => row.source_id)
      );
    } catch (error) {
      await appendAuditEvent("postgres.vector_delete.failure", {
        actor: "PostgresVectorStore",
        companyName: company,
        reason: error.message
      });
      return Result.fail(error.message);
    }
  }

  return {
    deleteBySourceIdIfUnreferenced: documentRepository.deleteBySourceIdIfUnreferenced,
    deleteBySourceIdsIfUnreferenced: documentRepository.deleteBySourceIdsIfUnreferenced,
    deleteUnlistedDocumentsBySourceId: documentRepository.deleteUnlistedDocumentsBySourceId,
    ensureSchema,
    readIndexRevision,
    readDocumentState: documentRepository.readDocumentState,
    readDocumentStatesBySourceId: documentRepository.readDocumentStatesBySourceId,
    reconcileDocument: documentRepository.reconcileDocument,
    upsertDocument,
    search,
    deleteBySourceIds,
    deleteUnlinkedCompanySources,
    isEnabled: () => Boolean(databaseUrl || getRuntimeEnvValue("DATABASE_URL") || "")
  };
}

async function readDiverseFallbackCandidates(pool, {
  companyName = "",
  sourceIds = [],
  embeddingDim,
  embeddingModel,
  limit = 16
} = {}) {
  if (!embeddingModel) throw new Error("Vector search requires embedding model identity");
  const scoped = Boolean(companyName || sourceIds.length);
  const perGroupLimit = scoped ? 8 : 1;
  const candidateLimit = scoped
    ? Math.max(limit * 8, 64)
    : Math.min(1000, Math.max(limit * 40, 640));
  return pool.query(`
    WITH ranked_candidates AS (
      SELECT id, document_id, source_id, company_name, chunk_index, trust_priority,
             content, metadata, embedding_json, created_at,
             ROW_NUMBER() OVER (
               PARTITION BY CASE
                 WHEN $1 <> '' OR $2::text[] IS NOT NULL THEN document_id
                 ELSE COALESCE(NULLIF(company_name, ''), document_id)
               END
               ORDER BY created_at DESC, chunk_index
             ) AS candidate_rank
      FROM wiki_chunks
      WHERE embedding_dim = $3
        AND embedding_model = $6
        AND jsonb_typeof(embedding_json) = 'array'
        AND jsonb_array_length(embedding_json) = $3
        AND ($1 = '' OR company_name = $1)
        AND ($2::text[] IS NULL OR source_id = ANY($2::text[]))
    )
    SELECT id, document_id, source_id, company_name, chunk_index, trust_priority,
           content, metadata, embedding_json
    FROM ranked_candidates
    WHERE candidate_rank <= $4
    ORDER BY candidate_rank, created_at DESC
    LIMIT $5
  `, [
    companyName,
    sourceIds.length ? sourceIds : null,
    embeddingDim,
    perGroupLimit,
    candidateLimit,
    embeddingModel
  ]);
}

function vectorLiteral(vector) {
  return `[${vector.map((value) => Number(value || 0).toFixed(8)).join(",")}]`;
}

function cosine(a, b) {
  const length = Math.min(a?.length || 0, b?.length || 0);
  if (!length) return 0;
  let dot = 0;
  let an = 0;
  let bn = 0;
  for (let index = 0; index < length; index += 1) {
    const av = Number(a[index] || 0);
    const bv = Number(b[index] || 0);
    dot += av * bv;
    an += av * av;
    bn += bv * bv;
  }
  return dot / ((Math.sqrt(an) || 1) * (Math.sqrt(bn) || 1));
}

module.exports = {
  createPostgresVectorStore,
  buildDocumentId,
  buildChunkId,
  stableHash,
  estimateTokens,
  vectorLiteral,
  readDiverseFallbackCandidates
};
