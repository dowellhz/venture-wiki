"use strict";

function buildLintHealthCounts(counts) {
  const normalized = {};
  for (const key of ["open", "error", "warn", "info", "awaitingReview"]) {
    const value = counts?.[key];
    if (value === null || value === undefined || value === "" || !Number.isSafeInteger(Number(value)) || Number(value) < 0) {
      throw new TypeError(`Invalid lint health count: ${key}`);
    }
    normalized[key] = Number(value);
  }
  return { ...normalized, score: Math.max(0, Math.min(100, 100 - normalized.error * 10 - normalized.warn * 3 - normalized.info)) };
}
module.exports = { buildLintHealthCounts };
