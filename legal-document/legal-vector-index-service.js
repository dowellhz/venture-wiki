"use strict";

function createLegalVectorIndexService({ embeddingService = null } = {}) {
  async function embedChunks(chunks = []) {
    if (!embeddingService?.embedTexts || !chunks.length) {
      return {
        chunks,
        trace: { vectorIndexStatus: "skipped", vectorIndexReason: "embedding-unavailable" }
      };
    }
    try {
      const embeddings = await embeddingService.embedTexts(chunks.map((chunk) => chunk.text || chunk.quote || ""));
      return {
        chunks: chunks.map((chunk, index) => attachEmbedding(chunk, embeddings[index] || [])),
        trace: {
          vectorIndexStatus: "indexed",
          vectorIndexedChunkCount: chunks.length,
          vectorEmbeddingDim: embeddings.find((embedding) => Array.isArray(embedding))?.length || 0
        }
      };
    } catch (error) {
      return {
        chunks,
        trace: {
          vectorIndexStatus: "failed",
          vectorIndexReason: error.message || String(error)
        }
      };
    }
  }

  function resolveEmbeddingIdentity() {
    return embeddingService?.resolveEmbeddingIdentity?.() || {
      provider: "none",
      model: "embedding-unavailable",
      dimensions: 0
    };
  }

  return { embedChunks, resolveEmbeddingIdentity };
}

function attachEmbedding(chunk = {}, embedding = []) {
  const vector = Array.isArray(embedding) ? embedding.map((value) => Number(value) || 0) : [];
  return {
    ...chunk,
    embedding: vector,
    embeddingDim: vector.length
  };
}

module.exports = {
  createLegalVectorIndexService
};
