"use strict";

const { lockMaterialIndexSource } = require("./indexing/postgres-material-index-source-guard.js");
const { lockJobExecutionWithClient } = require("./jobs/postgres-job-execution-guard.js");
const { Result } = require("../../shared/result.js");
const { withPooledTransaction } = require("../../shared/unit-of-work.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const {
  SOURCE_HAS_WIKI_REFERENCE_SQL,
  lockSourceLinkWritesWithClient
} = require("./postgres-source-link-query.js");
const {
  matchesDerivedArtifactState
} = require("../../shared/derived-artifact-model.js");

function createPostgresVectorDocumentRepository({
  getPool,
  ensureSchema,
  appendAuditEvent = async () => {},
  estimateTokens,
  vectorLiteral
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function readDocumentState(documentId) {
    const id = String(documentId || "").trim();
    if (!id) return null;
    const pool = await getPool();
    if (!pool) return null;
    await ensureSchema();
    const [documentResult, chunkResult] = await Promise.all([
      pool.query(`
        SELECT id, source_id, content_hash, metadata
        FROM wiki_documents
        WHERE id = $1
        LIMIT 1
      `, [id]),
      pool.query(`
        SELECT id, document_id, content_hash, embedding_model, embedding_dim, metadata
        FROM wiki_chunks
        WHERE document_id = $1
        ORDER BY chunk_index, id
      `, [id])
    ]);
    const document = documentResult.rows?.[0];
    if (!document) return null;
    return {
      id: document.id,
      sourceId: document.source_id,
      contentHash: document.content_hash,
      metadata: document.metadata || {},
      chunks: (chunkResult.rows || []).map(mapChunkState)
    };
  }

  async function readDocumentStatesBySourceId(sourceId) {
    const id = String(sourceId || "").trim();
    if (!id) return [];
    const pool = await getPool();
    if (!pool) return [];
    await ensureSchema();
    const result = await pool.query(`
      SELECT id, source_id, content_hash, metadata
      FROM wiki_documents
      WHERE source_id = $1
      ORDER BY id
    `, [id]);
    return (result.rows || []).map(mapDocumentState);
  }

  async function reconcileDocument({ document, chunks = [], expectedState, executionLease, sourceVersion } = {}) {
    const pool = await getPool();
    if (!pool) return { ok: false, skipped: true, reason: "postgres-disabled" };
    try {
      await ensureSchema();
      return await withPooledTransaction(pool, async (tx, { rollback }) => {
        const owned = await lockJobExecutionWithClient(tx, executionLease);
        if (!owned.ok) return rollback(owned);
        await lockVectorSource(tx, document.sourceId || document.id);
        const sourceOwned = await lockMaterialIndexSource(tx, document.sourceId, sourceVersion, executionLease);
        if (!sourceOwned.ok) return rollback(sourceOwned);
        if (expectedState) {
          const currentResult = await tx.query(`
            SELECT id, source_id, content_hash, metadata
            FROM wiki_documents
            WHERE id = $1
            LIMIT 1
            FOR UPDATE
          `, [document.id]);
          const current = currentResult.rows?.[0] ? mapDocumentState(currentResult.rows[0]) : null;
          if (!matchesDerivedArtifactState(current, expectedState)) {
            return {
              ok: false,
              conflict: true,
              reason: "document-state-changed",
              documentId: document.id
            };
          }
        }
        const beforeWrite = await lockJobExecutionWithClient(tx, executionLease);
        if (!beforeWrite.ok) return rollback(beforeWrite);
        await upsertDocumentRow(tx, document);
        const desiredChunkIds = chunks.map((chunk) => chunk.id);
        const deleted = await tx.query(`
          DELETE FROM wiki_chunks
          WHERE document_id = $1
            AND NOT (id = ANY($2::text[]))
        `, [document.id, desiredChunkIds]);
        let writtenChunks = 0;
        for (const chunk of chunks) {
          if (chunk.preserveExisting) continue;
          await upsertChunkRow(tx, document, chunk, { estimateTokens, vectorLiteral });
          writtenChunks += 1;
        }
        const afterWrite = await lockJobExecutionWithClient(tx, executionLease);
        if (!afterWrite.ok) return rollback(afterWrite);
        return {
          ok: true,
          chunks: chunks.length,
          writtenChunks,
          unchangedChunks: chunks.length - writtenChunks,
          deletedChunks: deleted.rowCount || 0
        };
      });
    } catch (error) {
      await audit.record("postgres.vector_index.failure", {
        actor: "PostgresVectorStore",
        documentId: document.id,
        reason: error.message
      });
      return Result.fail(error.message);
    }
  }

  async function deleteUnlistedDocumentsBySourceId(sourceId, retainedDocumentIds = [], options = {}) {
    const id = String(sourceId || "").trim();
    if (!id) return { ok: true, deletedDocuments: 0 };
    const retained = Array.from(new Set(retainedDocumentIds.map((item) => String(item || "").trim()).filter(Boolean)));
    const pool = await getPool();
    if (!pool) return { ok: false, skipped: true, reason: "postgres-disabled" };
    try {
      await ensureSchema();
      return await withPooledTransaction(pool, async (tx, { rollback }) => {
        const owned = await lockJobExecutionWithClient(tx, options.executionLease);
        if (!owned.ok) return rollback(owned);
        await lockVectorSource(tx, id);
        const sourceOwned = await lockMaterialIndexSource(tx, id, options.sourceVersion, options.executionLease);
        if (!sourceOwned.ok) return rollback(sourceOwned);
        const candidates = Array.isArray(options.deletableDocuments) ? options.deletableDocuments : null;
        let deletableIds = [];
        let conflicts = 0;
        if (candidates) {
          const candidateIds = candidates.map((item) => String(item?.id || "").trim()).filter(Boolean);
          const currentResult = candidateIds.length
            ? await tx.query(`
              SELECT id, source_id, content_hash, metadata
              FROM wiki_documents
              WHERE source_id = $1 AND id = ANY($2::text[])
              FOR UPDATE
            `, [id, candidateIds])
            : { rows: [] };
          const currentById = new Map((currentResult.rows || []).map((row) => [row.id, mapDocumentState(row)]));
          for (const candidate of candidates) {
            const current = currentById.get(candidate.id) || null;
            if (matchesDerivedArtifactState(current, candidate)) deletableIds.push(candidate.id);
            else conflicts += 1;
          }
        } else {
          const currentResult = await tx.query("SELECT id FROM wiki_documents WHERE source_id = $1 FOR UPDATE", [id]);
          deletableIds = (currentResult.rows || []).map((row) => row.id).filter((documentId) => !retained.includes(documentId));
        }
        const beforeDelete = await lockJobExecutionWithClient(tx, options.executionLease);
        if (!beforeDelete.ok) return rollback(beforeDelete);
        if (!deletableIds.length) return { ok: true, deletedDocuments: 0, conflicts };
        const result = await tx.query("DELETE FROM wiki_documents WHERE source_id = $1 AND id = ANY($2::text[])", [id, deletableIds]);
        const afterDelete = await lockJobExecutionWithClient(tx, options.executionLease);
        if (!afterDelete.ok) return rollback(afterDelete);
        return { ok: true, deletedDocuments: result.rowCount || 0, conflicts };
      });
    } catch (error) {
      await audit.record("postgres.vector_reconcile.failure", {
        actor: "PostgresVectorStore",
        sourceId: id,
        reason: error.message
      });
      return Result.fail(error.message);
    }
  }

  async function deleteBySourceIdIfUnreferenced(sourceId) {
    const id = String(sourceId || "").trim();
    if (!id) return { ok: true, deletedDocuments: 0 };
    const pool = await getPool();
    if (!pool) return { ok: false, skipped: true, reason: "postgres-disabled" };
    try {
      await ensureSchema();
      return await withPooledTransaction(pool, async (tx) => {
        await lockSourceLinkWritesWithClient(tx);
        await lockVectorSource(tx, id);
        const linkResult = await tx.query(SOURCE_HAS_WIKI_REFERENCE_SQL, [id]);
        if (linkResult.rows?.[0]?.linked) {
          return { ok: true, skipped: true, reason: "source-still-linked", deletedDocuments: 0 };
        }
        const result = await tx.query("DELETE FROM wiki_documents WHERE source_id = $1", [id]);
        return { ok: true, deletedDocuments: result.rowCount || 0 };
      });
    } catch (error) {
      await audit.record("postgres.vector_cleanup.failure", {
        actor: "PostgresVectorStore",
        sourceId: id,
        reason: error.message
      });
      return Result.fail(error.message);
    }
  }

  async function deleteBySourceIdsIfUnreferenced(sourceIds = []) {
    const ids = Array.from(new Set((sourceIds || []).map((sourceId) => String(sourceId || "").trim()).filter(Boolean)));
    const results = [];
    for (const sourceId of ids) results.push(await deleteBySourceIdIfUnreferenced(sourceId));
    return {
      ok: results.every((result) => result?.ok),
      deletedDocuments: results.reduce((total, result) => total + Number(result?.deletedDocuments || 0), 0),
      skippedSources: results.filter((result) => result?.skipped).length,
      results
    };
  }

  return {
    deleteBySourceIdIfUnreferenced,
    deleteBySourceIdsIfUnreferenced,
    deleteUnlistedDocumentsBySourceId,
    readDocumentState,
    readDocumentStatesBySourceId,
    reconcileDocument
  };
}

async function lockVectorSource(tx, sourceId) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [String(sourceId || "")]);
}

function mapDocumentState(document = {}) {
  return {
    id: document.id,
    sourceId: document.source_id,
    contentHash: document.content_hash || "",
    derivationRevision: document.metadata?.derivation?.revision || "",
    metadata: document.metadata || {}
  };
}

async function upsertDocumentRow(tx, document) {
  await tx.query(`
    INSERT INTO wiki_documents (
      id, source_id, company_name, title, source_type, trust_priority, uri,
      archive_path, markdown_path, content_hash, metadata
    )
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
    ON CONFLICT (id) DO UPDATE SET
      company_name = EXCLUDED.company_name,
      title = EXCLUDED.title,
      source_type = EXCLUDED.source_type,
      trust_priority = EXCLUDED.trust_priority,
      uri = EXCLUDED.uri,
      archive_path = EXCLUDED.archive_path,
      markdown_path = EXCLUDED.markdown_path,
      content_hash = EXCLUDED.content_hash,
      metadata = EXCLUDED.metadata
  `, [
    document.id,
    document.sourceId,
    document.companyName || "",
    document.title || "",
    document.sourceType || "",
    document.trustPriority || "",
    document.uri || "",
    document.archivePath || "",
    document.markdownPath || "",
    document.contentHash,
    JSON.stringify(document.metadata || {})
  ]);
}

async function upsertChunkRow(tx, document, chunk, { estimateTokens, vectorLiteral }) {
  await tx.query(`
    INSERT INTO wiki_chunks (
      id, document_id, source_id, company_name, chunk_index, trust_priority,
      content, content_hash, token_estimate, embedding_model, embedding_dim,
      embedding, embedding_json, metadata
    )
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb)
    ON CONFLICT (id) DO UPDATE SET
      document_id = EXCLUDED.document_id,
      source_id = EXCLUDED.source_id,
      company_name = EXCLUDED.company_name,
      chunk_index = EXCLUDED.chunk_index,
      trust_priority = EXCLUDED.trust_priority,
      content = EXCLUDED.content,
      content_hash = EXCLUDED.content_hash,
      token_estimate = EXCLUDED.token_estimate,
      embedding_model = EXCLUDED.embedding_model,
      embedding_dim = EXCLUDED.embedding_dim,
      embedding = EXCLUDED.embedding,
      embedding_json = EXCLUDED.embedding_json,
      metadata = EXCLUDED.metadata
  `, [
    chunk.id,
    document.id,
    document.sourceId,
    document.companyName || "",
    chunk.index,
    chunk.trustPriority || document.trustPriority || "",
    chunk.content,
    chunk.contentHash,
    chunk.tokenEstimate || estimateTokens(chunk.content),
    chunk.embeddingModel || "",
    chunk.embeddingDim || null,
    chunk.embedding && chunk.embedding.length === 1024 ? vectorLiteral(chunk.embedding) : null,
    JSON.stringify(chunk.embedding || []),
    JSON.stringify(chunk.metadata || {})
  ]);
}

function mapChunkState(chunk = {}) {
  return {
    id: chunk.id,
    documentId: chunk.document_id,
    contentHash: chunk.content_hash,
    embeddingModel: chunk.embedding_model || "",
    embeddingDim: Number(chunk.embedding_dim || 0),
    metadata: chunk.metadata || {}
  };
}

module.exports = {
  createPostgresVectorDocumentRepository,
  mapChunkState,
  mapDocumentState
};
