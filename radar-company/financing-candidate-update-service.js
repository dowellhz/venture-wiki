"use strict";

const { candidateKey } = require("./auto-ingest-utils.js");

function createCandidateAutoIngestMarker({
  readReconciledState,
  writeRadarState,
  patchFinancingRadarCandidate = null
}) {
  return async (candidate, patch) => {
    if (typeof patchFinancingRadarCandidate === "function") {
      const updated = await patchFinancingRadarCandidate(candidate, patch);
      // A rejected authoritative write must never fall back to a stale aggregate.
      if (!updated) {
        const error = new Error("候选状态或执行所有权已变化，请重新读取后重试");
        error.code = "RADAR_CANDIDATE_WRITE_CONFLICT";
        error.candidateId = candidateKey(candidate);
        error.stage = "candidate-persist";
        throw error;
      }
      Object.assign(candidate, updated);
      return updated;
    }
    const latest = await readReconciledState();
    const key = candidateKey(candidate);
    const candidates = (latest.financingRadar?.candidates || []).map((item) => (
      candidateKey(item) === key ? { ...item, ...patch } : item
    ));
    await writeRadarState({
      ...(latest.financingRadar || {}), candidates, updatedAt: new Date().toISOString()
    });
  };
}

module.exports = { createCandidateAutoIngestMarker };
