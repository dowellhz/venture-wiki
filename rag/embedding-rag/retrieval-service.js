const { embedWithIdentity, embeddingIdentityKey } = require("../../shared-ai/embedding-identity.js");
"use strict";

const { cosineSimilarity, keywordSimilarity } = require("./vector-math.js");

function createRetrievalService({ embedTexts, embedTextsWithIdentity, rerankerService = null, vectorStore = null, audit = null } = {}) {
  async function retrieveChunks(chunks, queries, options = {}) {
    options.signal?.throwIfAborted?.();
    if (!chunks.length) return [];
    const queryTexts = queries.map((query) => query.text);
    const chunkTexts = chunks.map((chunk) => chunk.text);
    const [queryResult, chunkResult] = await Promise.all([
      embedWithIdentity({ embedTexts, embedTextsWithIdentity }, queryTexts, options),
      embedWithIdentity({ embedTexts, embedTextsWithIdentity }, chunkTexts, options)
    ]);
    if (embeddingIdentityKey(queryResult.identity) !== embeddingIdentityKey(chunkResult.identity)) {
      throw new Error("Query and content embedding model identities differ");
    }
    const queryEmbeddings = queryResult.vectors;
    const chunkEmbeddings = chunkResult.vectors;
    options.signal?.throwIfAborted?.();
    const scored = chunks.map((chunk, index) => {
      const embeddingScore = Math.max(
        ...queryEmbeddings.map((queryEmbedding) => cosineSimilarity(queryEmbedding, chunkEmbeddings[index]))
      );
      const keywordScore = Math.max(...queries.map((query) => keywordSimilarity(query.text, chunk.text)));
      const priorityBoost = chunk.priority === "upload" ? 0.18 : chunk.priority === "current" ? 0.08 : 0;
      return {
        ...chunk,
        score: Number((embeddingScore * 0.72 + keywordScore * 0.28 + priorityBoost).toFixed(4))
      };
    });
    const limit = Math.max(1, options.maxChunks || 24);
    const ranked = scored
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, limit * 2);
    const reranked = rerankerService?.rerank
      ? await rerankerService.rerank({
        query: queries.map((query) => query.text).join("\n"),
        items: ranked,
        textOf: (item) => item.text,
        limit,
        context: options,
        signal: options.signal
      })
      : ranked.slice(0, limit);
    options.signal?.throwIfAborted?.();
    return reranked.sort((a, b) => a.index - b.index);
  }

  async function retrieveDatabaseChunks(material, queries, options = {}) {
    options.signal?.throwIfAborted?.();
    if (!vectorStore?.search || !vectorStore?.isEnabled?.()) return [];
    try {
      const generated = await embedWithIdentity({ embedTexts, embedTextsWithIdentity }, queries.slice(0, 6).map((query) => query.text), options);
      const queryEmbeddings = generated.vectors;
      const rows = [];
      for (const embedding of queryEmbeddings) {
        options.signal?.throwIfAborted?.();
        const hits = await vectorStore.search({
          signal: options.signal,
          companyName: material.companyName || "",
          sourceIds: material.sourceIds || [],
          queryEmbedding: embedding,
          embeddingModel: embeddingIdentityKey(generated.identity),
          limit: options.limit || 8
        });
        options.signal?.throwIfAborted?.();
        rows.push(...hits);
      }
      const unique = uniqueRows(rows)
        .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
        .slice(0, Math.max(options.limit || 8, 1) * 2);
      const selected = rerankerService?.rerank
        ? await rerankerService.rerank({
          query: queries.map((query) => query.text).join("\n"),
          items: unique,
          textOf: (item) => item.content || "",
          limit: options.limit || 8,
          context: options,
          signal: options.signal
        })
        : unique.slice(0, options.limit || 8);
      options.signal?.throwIfAborted?.();
      return selected;
    } catch (error) {
      options.signal?.throwIfAborted?.();
      if (options.ragStageState) options.ragStageState.incomplete = true;
      await audit?.record?.("rag.database_retrieve.failure", {
        actor: "RAG",
        companyName: material.companyName || "",
        reason: error.message
      });
      return [];
    }
  }

  return { retrieveChunks, retrieveDatabaseChunks };
}

function uniqueRows(rows) {
  const seen = new Set();
  return rows.filter((row) => {
    const key = row.id || row.chunk_id || `${row.source_id || ""}:${row.content_hash || row.content || ""}`;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports = {
  createRetrievalService,
  uniqueRows
};
