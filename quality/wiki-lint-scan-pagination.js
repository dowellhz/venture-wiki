function normalizeLintScanBatchSize(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.max(1, Math.floor(number)) : 0;
}

function buildLintScanSummary(state = {}, batchSize = 0) {
  const page = state.lintScanPage || {};
  const entryPage = page.entries || {};
  const sourcePage = page.sources || {};
  const entries = Number(entryPage.total ?? (Array.isArray(state.entries) ? state.entries.length : 0));
  const sources = Number(sourcePage.total ?? (Array.isArray(state.sources) ? state.sources.length : 0));
  const returnedEntries = Number(entryPage.returned ?? (Array.isArray(state.entries) ? state.entries.length : 0));
  const returnedSources = Number(sourcePage.returned ?? (Array.isArray(state.sources) ? state.sources.length : 0));
  const entryOffset = Math.max(0, Number(entryPage.offset) || 0);
  const sourceOffset = Math.max(0, Number(sourcePage.offset) || 0);
  const partial = Boolean(entryPage.hasMore || sourcePage.hasMore);
  if (!batchSize) {
    return { batchSize: 0, entryBatches: returnedEntries ? 1 : 0, sourceBatches: returnedSources ? 1 : 0, entries, sources, returnedEntries, returnedSources, entryOffset, sourceOffset, partial };
  }
  return {
    batchSize,
    entryBatches: Math.ceil(returnedEntries / batchSize),
    sourceBatches: Math.ceil(returnedSources / batchSize),
    entries,
    sources,
    returnedEntries,
    returnedSources,
    entryOffset,
    sourceOffset,
    partial
  };
}

function chunkItems(items = [], batchSize = 0) {
  const values = Array.isArray(items) ? items : [];
  const size = normalizeLintScanBatchSize(batchSize);
  if (!size || values.length <= size) return [values];
  const chunks = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

module.exports = {
  normalizeLintScanBatchSize,
  buildLintScanSummary,
  chunkItems
};
