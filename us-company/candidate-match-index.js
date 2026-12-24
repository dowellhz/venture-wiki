"use strict";

// Scoped to one batch. Entries may gain aliases after a merge, so index the
// replacement too. The domain predicate always rechecks the current row.
function createCandidateMatchIndex(rows, keysFor) {
  const positions = Object.create(null);
  function record(index) {
    for (const key of keysFor(rows[index])) {
      (positions[key] ??= new Set()).add(index);
    }
  }
  for (let index = 0; index < rows.length; index++) record(index);

  function matchingPositions(candidate) {
    const indexes = new Set();
    for (const key of keysFor(candidate)) {
      for (const index of positions[key] || []) indexes.add(index);
    }
    // Preserve the original first-match rule even across multiple shared keys.
    return Array.from(indexes).sort((a, b) => a - b);
  }
  function findIndex(candidate, accepts) {
    return matchingPositions(candidate).find(index => accepts(rows[index], candidate)) ?? -1;
  }
  function matchingRows(candidate) {
    return matchingPositions(candidate).map(index => rows[index]);
  }
  return { record, findIndex, matchingRows };
}

module.exports = { createCandidateMatchIndex };
