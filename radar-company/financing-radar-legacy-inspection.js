"use strict";

// Inspection only: a clean report is not authorization to import or reset budgets.
function inspectFinancingRadarLegacySnapshot(snapshot, { stableHash, candidateKey, runKey }) {
  const conflicts = [];
  const sources = {};
  const collections = {};
  for (const [kind, keyOf] of [["candidates", candidateKey], ["runs", runKey]]) {
    const splitKey = kind === "candidates" ? "financingRadarCandidates" : "financingRadarRuns";
    const paths = [[`financingRadar.${kind}`, snapshot.financingRadar?.[kind]], [splitKey, snapshot[splitKey]]];
    const records = new Map();
    for (const [path, value] of paths) {
      if (value === undefined) continue;
      if (!Array.isArray(value)) {
        conflicts.push({ code: "invalid-collection", path });
        sources[path] = { count: null, fingerprint: stableHash(value) };
        continue;
      }
      sources[path] = { count: value.length, fingerprint: stableHash(value) };
      const seen = new Set();
      value.forEach((data, index) => {
        const location = `${path}[${index}]`;
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          conflicts.push({ code: "invalid-record", path: location });
          return;
        }
        const key = String(keyOf(data) || "").trim();
        if (!key) {
          conflicts.push({ code: "missing-identity", path: location });
          return;
        }
        if (seen.has(key)) conflicts.push({ code: "duplicate-identity", key, path: location });
        seen.add(key);
        const fingerprint = stableHash(data);
        const previous = records.get(key);
        if (previous) {
          if (previous.fingerprint !== fingerprint) {
            conflicts.push({ code: "conflicting-record", key, paths: [...previous.paths, location] });
          }
          previous.paths.push(location);
        } else {
          records.set(key, { key, fingerprint, paths: [location], data: structuredClone(data) });
        }
      });
    }
    if (paths.every(([, value]) => Array.isArray(value))
      && stableHash(paths[0][1]) !== stableHash(paths[1][1])) {
      conflicts.push({ code: "divergent-collections", paths: paths.map(([path]) => path) });
    }
    collections[kind] = [...records.values()];
  }
  return {
    version: 1,
    fingerprint: stableHash({ version: 1, snapshot }),
    sources,
    collections,
    conflicts,
    requiresReconciliation: conflicts.length > 0
  };
}

module.exports = { inspectFinancingRadarLegacySnapshot };
