"use strict";

function createLegalVectorMaintenanceService({ store, vectorIndexService } = {}) {
  async function ensureChunkEmbeddings(chunks = []) {
    const missing = chunks.filter((chunk) => !Array.isArray(chunk.embedding) || !chunk.embedding.length);
    if (!missing.length) return { status: "ready", updatedFileCount: 0, updatedChunkCount: 0 };
    let updatedFileCount = 0;
    let updatedChunkCount = 0;
    const chunksByFileId = new Map();
    for (const chunk of chunks) {
      const key = chunk.fileId || "";
      if (!key) continue;
      if (!chunksByFileId.has(key)) chunksByFileId.set(key, []);
      chunksByFileId.get(key).push(chunk);
    }
    for (const [fileId, fileChunks] of chunksByFileId.entries()) {
      if (!fileChunks.some((chunk) => !Array.isArray(chunk.embedding) || !chunk.embedding.length)) continue;
      const vectorIndex = await vectorIndexService.embedChunks(fileChunks);
      if (vectorIndex.trace?.vectorIndexStatus !== "indexed") continue;
      await store.replaceChunks?.(fileId, vectorIndex.chunks || fileChunks);
      updatedFileCount += 1;
      updatedChunkCount += vectorIndex.chunks?.length || 0;
    }
    return {
      status: updatedFileCount > 0 ? "updated" : "skipped",
      updatedFileCount,
      updatedChunkCount
    };
  }

  return { ensureChunkEmbeddings };
}

module.exports = {
  createLegalVectorMaintenanceService
};
