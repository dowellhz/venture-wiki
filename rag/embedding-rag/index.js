"use strict";

const { chunkText } = require("../chunker.js");
const { buildRetrievalQueries } = require("../retrieval-query-builder.js");
const { formatRagContext } = require("../context-builder.js");
const { createEmbeddingRagService } = require("./embedding-rag-service.js");
const { getLocalEmbeddingConfig } = require("./embedding-config.js");
const {
  cosineSimilarity,
  hashEmbedding,
  keywordSimilarity
} = require("./vector-math.js");

module.exports = {
  createEmbeddingRagService,
  chunkText,
  hashEmbedding,
  cosineSimilarity,
  keywordSimilarity,
  buildRetrievalQueries,
  formatRagContext,
  getLocalEmbeddingConfig
};
