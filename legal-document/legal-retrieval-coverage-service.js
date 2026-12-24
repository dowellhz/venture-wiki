"use strict";

function ensureRetrievalCoverage({ hits = [], candidates = [], queryCount = 1, limit = 8, maxPerFile = 3 } = {}) {
  const selected = dedupeHits(hits).slice(0, limit);
  const coveredRoutes = collectRoutes(selected);
  const additions = [];

  for (let route = 0; route < queryCount; route += 1) {
    if (coveredRoutes.has(route)) continue;
    const candidate = candidates.find((item) => routesOf(item).includes(route) && !containsHit(selected, item));
    if (!candidate) continue;
    addWithLimit(selected, candidate, { limit, maxPerFile });
    additions.push(candidate.id || `${candidate.fileId}:${candidate.chunkIndex}`);
    routesOf(candidate).forEach((item) => coveredRoutes.add(item));
  }

  const candidateFileCount = new Set(candidates.map(fileIdOf).filter(Boolean)).size;
  const selectedFiles = new Set(selected.map(fileIdOf).filter(Boolean));
  if (candidateFileCount > 1 && selectedFiles.size < 2) {
    const candidate = candidates.find((item) => !selectedFiles.has(fileIdOf(item)) && !containsHit(selected, item));
    if (candidate) {
      addWithLimit(selected, candidate, { limit, maxPerFile });
      additions.push(candidate.id || `${candidate.fileId}:${candidate.chunkIndex}`);
    }
  }

  const finalHits = diversify(selected, { limit, maxPerFile });
  const finalCoveredRoutes = collectRoutes(finalHits);
  return {
    hits: finalHits,
    trace: {
      coverageStatus: finalCoveredRoutes.size >= queryCount ? "covered" : "partial",
      retrievalQueryCount: queryCount,
      coveredRetrievalQueryCount: finalCoveredRoutes.size,
      coverageAddedChunkIds: Array.from(new Set(additions.filter(Boolean)))
    }
  };
}

function addWithLimit(selected, candidate, { limit, maxPerFile }) {
  if (selected.length < limit) {
    selected.push(candidate);
    return;
  }
  const candidateRoutes = new Set(routesOf(candidate));
  const routeCounts = countRoutes(selected);
  let replaceIndex = selected.length - 1;
  for (let index = selected.length - 1; index >= 0; index -= 1) {
    const itemRoutes = routesOf(selected[index]);
    const redundant = itemRoutes.length === 0 || itemRoutes.every((route) => (routeCounts.get(route) || 0) > 1 && !candidateRoutes.has(route));
    if (redundant && canReplaceFile(selected, index, candidate, maxPerFile)) {
      replaceIndex = index;
      break;
    }
  }
  selected.splice(replaceIndex, 1, candidate);
}

function canReplaceFile(selected, index, candidate, maxPerFile) {
  const candidateFileId = fileIdOf(candidate);
  if (!candidateFileId) return true;
  const count = selected.filter((item, itemIndex) => itemIndex !== index && fileIdOf(item) === candidateFileId).length;
  return count < maxPerFile;
}

function diversify(hits, { limit, maxPerFile }) {
  const selected = [];
  const perFile = new Map();
  for (const hit of hits) {
    const fileId = fileIdOf(hit);
    if (fileId && (perFile.get(fileId) || 0) >= maxPerFile) continue;
    selected.push(hit);
    if (fileId) perFile.set(fileId, (perFile.get(fileId) || 0) + 1);
    if (selected.length >= limit) break;
  }
  return selected;
}

function dedupeHits(hits) {
  const seen = new Set();
  return hits.filter((hit) => {
    const key = hit.id || `${hit.fileId}:${hit.chunkIndex}`;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function containsHit(hits, candidate) {
  const key = candidate.id || `${candidate.fileId}:${candidate.chunkIndex}`;
  return hits.some((hit) => (hit.id || `${hit.fileId}:${hit.chunkIndex}`) === key);
}

function collectRoutes(hits) {
  return new Set(hits.flatMap(routesOf));
}

function countRoutes(hits) {
  const counts = new Map();
  hits.flatMap(routesOf).forEach((route) => counts.set(route, (counts.get(route) || 0) + 1));
  return counts;
}

function routesOf(hit = {}) {
  return Array.isArray(hit.retrievalQueryIndexes)
    ? hit.retrievalQueryIndexes.map(Number).filter(Number.isInteger)
    : [];
}

function fileIdOf(hit = {}) {
  return hit.fileId || hit.file?.id || "";
}

module.exports = { ensureRetrievalCoverage };
