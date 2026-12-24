"use strict";

const { cosineSimilarity } = require("../rag/embedding-rag-service.js");
const { buildRetrievalObservation } = require("./legal-retrieval-observation-service.js");
const { ensureRetrievalCoverage } = require("./legal-retrieval-coverage-service.js");
const {
  buildSearchText,
  combinedRerankScore,
  legalExactScore,
  legalIntentScore,
  overlapScore,
  scoreTerms,
  tokenize
} = require("./legal-retrieval-scoring-service.js");

function createLegalRetrievalService({ embeddingService = null, rerankerService = null } = {}) {
  function retrieve({ question = "", chunks = [], files = [], limit = 8 } = {}) {
    const terms = tokenize(question);
    const fileById = new Map(files.map((file) => [file.id, file]));
    const hits = chunks
      .map((chunk) => {
        const text = buildSearchText(chunk).toLowerCase();
        const keywordScore = scoreTerms(terms, text) + overlapScore(question, text);
        const exactScore = legalExactScore(question, chunk);
        const intentScore = legalIntentScore(question, chunk);
        const score = exactScore + keywordScore + intentScore;
        return {
          ...chunk,
          file: fileById.get(chunk.fileId),
          exactScore,
          keywordScore,
          intentScore,
          score
        };
      })
      .filter((chunk) => chunk.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return {
      hits,
      trace: {
        strategy: "keyword-overlap",
        termCount: terms.length,
        candidateChunkCount: chunks.length,
        hitCount: hits.length,
        ...buildRetrievalObservation({
          chunks,
          files,
          hits,
          candidates: hits
        })
      }
    };
  }

  async function retrieveHybrid({ question = "", originalQuestion = "", queries = [], chunks = [], files = [], limit = 8 } = {}) {
    const rerankQuestion = originalQuestion || question;
    const retrievalQueries = normalizeRetrievalQueries(queries.length ? queries : [question]);
    const candidateLimit = Math.max(limit * 8, 64);
    const keywordResults = retrievalQueries.map((query, queryIndex) => {
      const result = retrieve({ question: query, chunks, files, limit: candidateLimit });
      return {
        ...result,
        hits: result.hits.map((hit, rank) => ({
          ...hit,
          keywordScore: Number(hit.score || 0),
          keywordRrfScore: reciprocalRank(rank),
          retrievalQueryIndexes: [queryIndex]
        }))
      };
    });
    const keywordHits = fuseCandidateLists(keywordResults.map((result) => result.hits), { scoreField: "keywordScore", rrfField: "keywordRrfScore" })
      .sort((a, b) => candidateScore(b) - candidateScore(a))
      .slice(0, candidateLimit);
    const embeddedChunks = chunks.filter((chunk) => Array.isArray(chunk.embedding) && chunk.embedding.length);
    if (!embeddingService?.embedTexts || !embeddedChunks.length) {
      const reranked = await rerankCandidates({ question: rerankQuestion, hits: keywordHits, limit });
      const covered = ensureRetrievalCoverage({ hits: reranked.hits, candidates: keywordHits, queryCount: retrievalQueries.length, limit });
      return {
        hits: covered.hits,
        trace: {
          ...keywordResults[0]?.trace,
          ...reranked.trace,
          ...covered.trace,
          vectorSearchStatus: !embeddingService?.embedTexts ? "skipped" : "no_vectors",
          vectorIndexedChunkCount: embeddedChunks.length,
          retrievalQueryCount: retrievalQueries.length,
          ...buildRetrievalObservation({
            chunks,
            files,
            hits: covered.hits,
            candidates: keywordHits,
            keywordHits
          })
        }
      };
    }
    try {
      const queryEmbeddings = await embeddingService.embedTexts(retrievalQueries);
      const embeddingEntries = (Array.isArray(queryEmbeddings) ? queryEmbeddings : [])
        .map((embedding, queryIndex) => ({ embedding, queryIndex }))
        .filter(({ embedding }) => Array.isArray(embedding) && embedding.length);
      if (!embeddingEntries.length) {
        const hits = keywordHits.slice(0, limit);
        return {
          hits,
          trace: {
            ...keywordResults[0]?.trace,
            vectorSearchStatus: "empty_query_embedding",
            vectorIndexedChunkCount: embeddedChunks.length,
            retrievalQueryCount: retrievalQueries.length,
            ...buildRetrievalObservation({
              chunks,
              files,
              hits,
              candidates: keywordHits,
              keywordHits
            })
          }
        };
      }
      const fileById = new Map(files.map((file) => [file.id, file]));
      const keywordById = new Map(keywordHits.map((chunk) => [chunkKey(chunk), chunk]));
      const vectorLists = embeddingEntries.map(({ embedding: queryEmbedding, queryIndex }) => embeddedChunks
        .map((chunk) => ({
          ...chunk,
          file: fileById.get(chunk.fileId),
          vectorScore: cosineSimilarity(queryEmbedding, chunk.embedding || []),
          vectorRrfScore: 0,
          exactScore: legalExactScore(rerankQuestion, chunk),
          intentScore: legalIntentScore(rerankQuestion, chunk),
          retrievalQueryIndexes: [queryIndex]
        }))
        .filter((chunk) => Number(chunk.vectorScore || 0) > 0)
        .sort((a, b) => Number(b.vectorScore || 0) - Number(a.vectorScore || 0))
        .slice(0, candidateLimit)
        .map((chunk, rank) => ({ ...chunk, vectorRrfScore: reciprocalRank(rank) })));
      const vectorHits = fuseCandidateLists(vectorLists, { scoreField: "vectorScore", rrfField: "vectorRrfScore" })
        .map((chunk) => {
          const keyword = keywordById.get(chunkKey(chunk));
          return {
            ...chunk,
            keywordScore: Number(keyword?.keywordScore || 0),
            keywordRrfScore: Number(keyword?.keywordRrfScore || 0),
            retrievalQueryIndexes: mergeIndexes(chunk.retrievalQueryIndexes, keyword?.retrievalQueryIndexes),
            score: Number(chunk.vectorScore || 0) * 120
              + Number(chunk.vectorRrfScore || 0) * 180
              + Number(chunk.exactScore || 0)
              + Number(chunk.intentScore || 0)
              + Number(keyword?.keywordScore || 0) * 0.35
              + Number(keyword?.keywordRrfScore || 0) * 90
          };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, candidateLimit);
      const mergedCandidates = mergeHits(vectorHits, keywordHits)
        .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
        .slice(0, candidateLimit);
      const reranked = await rerankCandidates({ question: rerankQuestion, hits: mergedCandidates, limit, maxPerFile: 3 });
      const covered = ensureRetrievalCoverage({ hits: reranked.hits, candidates: mergedCandidates, queryCount: retrievalQueries.length, limit, maxPerFile: 3 });
      return {
        hits: covered.hits,
        trace: {
          ...keywordResults[0]?.trace,
          ...reranked.trace,
          ...covered.trace,
          strategy: vectorHits.length ? "vector+keyword" : "keyword-overlap",
          vectorSearchStatus: vectorHits.length ? "searched" : "no_vector_hits",
          vectorIndexedChunkCount: embeddedChunks.length,
          vectorHitCount: vectorHits.length,
          vectorCandidateCount: vectorHits.length,
          mergedCandidateCount: mergedCandidates.length,
          vectorEmbeddingDim: embeddingEntries[0]?.embedding?.length || 0,
          retrievalQueryCount: retrievalQueries.length,
          hitCount: covered.hits.length,
          ...buildRetrievalObservation({
            chunks,
            files,
            hits: covered.hits,
            candidates: mergedCandidates,
            keywordHits,
            vectorHits
          })
        }
      };
    } catch (error) {
      const hits = keywordHits.slice(0, limit);
      return {
        hits,
        trace: {
          ...keywordResults[0]?.trace,
          vectorSearchStatus: "failed",
          vectorSearchError: error.message || String(error),
          vectorIndexedChunkCount: embeddedChunks.length,
          ...buildRetrievalObservation({
            chunks,
            files,
            hits,
            candidates: keywordHits,
            keywordHits
          })
        }
      };
    }
  }

  async function rerankCandidates({ question = "", hits = [], limit = 8, maxPerFile = 3 } = {}) {
    const candidates = hits.slice(0, Math.max(limit * 3, limit));
    if (!candidates.length) return { hits: [], trace: { rerankStatus: "skipped", rerankCandidateCount: 0 } };
    if (!rerankerService?.rerank || rerankerService.isEnabled?.() === false || candidates.length <= 1) {
      const ranked = diversifyHits(localRerank(question, candidates), { limit, maxPerFile });
      return {
        hits: ranked,
        trace: {
          rerankStatus: rerankerService?.rerank ? "local_fallback" : "local",
          rerankCandidateCount: candidates.length
        }
      };
    }
    try {
      const reranked = await rerankerService.rerank({
        query: question,
        items: candidates,
        textOf: (item) => buildSearchText(item),
        limit
      });
      const hits = diversifyHits(Array.isArray(reranked) ? reranked : candidates, { limit, maxPerFile });
      return {
        hits,
        trace: {
          rerankStatus: rerankerService.isEnabled?.() === false ? "fallback" : "external",
          rerankCandidateCount: candidates.length
        }
      };
    } catch (error) {
      return {
        hits: diversifyHits(localRerank(question, candidates), { limit, maxPerFile }),
        trace: {
          rerankStatus: "failed",
          rerankError: error.message || String(error),
          rerankCandidateCount: candidates.length
        }
      };
    }
  }

  return { retrieve, retrieveHybrid };
}

function retrieveChunks(question = "", chunks = [], files = []) {
  return createLegalRetrievalService().retrieve({ question, chunks, files }).hits;
}

function expandAdjacentHits({ hits = [], chunks = [], files = [], limit = 14, neighborWindow = 1 } = {}) {
  const fileById = new Map(files.map((file) => [file.id, file]));
  const chunkByPosition = new Map(chunks.map((chunk) => [`${chunk.fileId}:${chunk.chunkIndex}`, chunk]));
  const byId = new Map();
  const add = (chunk, base = null, distance = 0) => {
    if (!chunk) return;
    const key = chunk.id || `${chunk.fileId}:${chunk.chunkIndex}`;
    if (!key || byId.has(key)) return;
    byId.set(key, {
      ...chunk,
      file: chunk.file || fileById.get(chunk.fileId),
      score: Number(base?.score || chunk.score || 0) - distance * 0.01,
      expandedFromChunkId: distance ? base?.id || "" : ""
    });
  };
  for (const hit of hits) {
    add(hit, hit, 0);
    for (let offset = 1; offset <= neighborWindow; offset += 1) {
      add(chunkByPosition.get(`${hit.fileId}:${Number(hit.chunkIndex || 0) - offset}`), hit, offset);
      add(chunkByPosition.get(`${hit.fileId}:${Number(hit.chunkIndex || 0) + offset}`), hit, offset);
    }
    if (byId.size >= limit) break;
  }
  return Array.from(byId.values()).slice(0, limit);
}

function localRerank(question = "", hits = []) {
  return hits.slice().sort((a, b) => {
    const scoreA = combinedRerankScore(question, a);
    const scoreB = combinedRerankScore(question, b);
    return scoreB - scoreA;
  });
}

function mergeHits(primary = [], secondary = []) {
  const byId = new Map();
  for (const hit of [...primary, ...secondary]) {
    const key = chunkKey(hit);
    if (!key) continue;
    const current = byId.get(key);
    if (!current) {
      byId.set(key, hit);
      continue;
    }
    const preferred = Number(hit.score || 0) > Number(current.score || 0) ? hit : current;
    byId.set(key, {
      ...current,
      ...preferred,
      keywordScore: Math.max(Number(current.keywordScore || 0), Number(hit.keywordScore || 0)),
      keywordRrfScore: Number(current.keywordRrfScore || 0) + Number(hit.keywordRrfScore || 0),
      vectorScore: Math.max(Number(current.vectorScore || 0), Number(hit.vectorScore || 0)),
      vectorRrfScore: Number(current.vectorRrfScore || 0) + Number(hit.vectorRrfScore || 0),
      retrievalQueryIndexes: mergeIndexes(current.retrievalQueryIndexes, hit.retrievalQueryIndexes)
    });
  }
  return Array.from(byId.values());
}

function fuseCandidateLists(lists = [], { scoreField = "score", rrfField = "rrfScore" } = {}) {
  const byId = new Map();
  for (const list of lists) {
    for (const hit of list) {
      const key = chunkKey(hit);
      if (!key) continue;
      const current = byId.get(key);
      if (!current) {
        byId.set(key, hit);
        continue;
      }
      const preferred = Number(hit[scoreField] || 0) > Number(current[scoreField] || 0) ? hit : current;
      byId.set(key, {
        ...current,
        ...preferred,
        [scoreField]: Math.max(Number(current[scoreField] || 0), Number(hit[scoreField] || 0)),
        [rrfField]: Number(current[rrfField] || 0) + Number(hit[rrfField] || 0),
        retrievalQueryIndexes: mergeIndexes(current.retrievalQueryIndexes, hit.retrievalQueryIndexes)
      });
    }
  }
  return Array.from(byId.values());
}

function normalizeRetrievalQueries(queries = []) {
  const normalized = Array.from(new Set((Array.isArray(queries) ? queries : [])
    .map((query) => String(query || "").trim())
    .filter(Boolean)));
  return normalized.length ? normalized.slice(0, 5) : [""];
}

function candidateScore(hit = {}) {
  return Number(hit.keywordScore || hit.score || 0) + Number(hit.keywordRrfScore || 0) * 180;
}

function reciprocalRank(rank) {
  return 1 / (60 + Number(rank || 0) + 1);
}

function mergeIndexes(left, right) {
  return Array.from(new Set([...(Array.isArray(left) ? left : []), ...(Array.isArray(right) ? right : [])]
    .map(Number)
    .filter(Number.isInteger)))
    .sort((a, b) => a - b);
}

function chunkKey(hit = {}) {
  return hit.id || (hit.fileId ? `${hit.fileId}:${hit.chunkIndex || 0}` : "");
}

function diversifyHits(hits = [], { limit = 8, maxPerFile = 3 } = {}) {
  const fileIds = new Set(hits.map((hit) => hit.fileId || hit.file?.id || "").filter(Boolean));
  if (fileIds.size <= 1) return hits.slice(0, limit);
  const selected = [];
  const perFile = new Map();
  for (const hit of hits) {
    const fileId = hit.fileId || hit.file?.id || "";
    const count = perFile.get(fileId) || 0;
    if (fileId && count >= maxPerFile) continue;
    selected.push(hit);
    if (fileId) perFile.set(fileId, count + 1);
    if (selected.length >= limit) return selected;
  }
  return selected;
}

module.exports = {
  createLegalRetrievalService,
  expandAdjacentHits,
  retrieveChunks,
  tokenize
};
