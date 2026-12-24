"use strict";
const { validateManualEvidenceProgress } = require("./manual-evidence-progress-contract.js");
const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { validateCandidateSourceCheckpointPatch } = require("../shared/radar-candidate-source-checkpoint.js");
function createManualEvidenceSourceIntent(identity, snapshot, progress) {
  if (typeof identity?.candidateKey !== "string" || !identity.candidateKey.trim() || identity.candidateKey.length > 1024
    || typeof identity.leaseId !== "string" || !identity.leaseId.trim() || identity.leaseId.length > 1024
    || !Number.isSafeInteger(identity.version) || identity.version < 1) {
    return Result.fail("来源恢复记录缺少原执行身份", { code: "RADAR_SOURCE_INTENT_INVALID" });
  }
  const checked = validateCandidateSourceCheckpointPatch({ sourceTextRef: snapshot?.ref, sourceTextSnapshot: snapshot,
    sourceTextTruncated: false, manualEvidenceEvaluationStatus: "pending", manualEvidenceUrls: [] });
  if (!checked.ok) return checked;
  const sourceSnapshot = checked.patch.sourceTextSnapshot;
  const owner = { candidateKey: identity.candidateKey, leaseId: identity.leaseId, version: identity.version };
  const stage = progress === undefined ? null : validateManualEvidenceProgress(progress);
  if (stage && !stage.ok) return stage;
  const identityParts = [owner.candidateKey, sourceSnapshot.ref, sourceSnapshot.digest];
  if (stage) identityParts.push(owner.leaseId, owner.version, stage.progress);
  const id = createHash("sha256").update(JSON.stringify(identityParts)).digest("hex");
  const intent = { version: stage ? 2 : 1, id, identity: owner, sourceSnapshot, ...(stage ? { progress: stage.progress } : {}) };
  if (Buffer.byteLength(JSON.stringify(intent), "utf8") > 256 * 1024) return Result.fail("来源恢复记录超过限额", { code: "RADAR_SOURCE_INTENT_INVALID" });
  return Result.ok({ intent });
}
function validateManualEvidenceSourceIntent(value) {
  if (value?.version === 3) return validateCompactedIntent(value);
  const checked = createManualEvidenceSourceIntent(value?.identity, value?.sourceSnapshot, value?.version === 2 ? value.progress : undefined);
  if (!checked.ok || value?.version !== checked.intent.version || value.id !== checked.intent.id) {
    return Result.fail("来源恢复记录无效", { code: "RADAR_SOURCE_INTENT_INVALID" });
  }
  return checked;
}
function compactManualEvidenceSourceIntent(value) {
  const checked = validateManualEvidenceSourceIntent(value);
  if (!checked.ok || checked.intent.version !== 2) {
    return Result.fail("来源恢复记录不满足压缩条件", { code: "RADAR_SOURCE_INTENT_COMPACTION_INVALID" });
  }
  const intent = {
    version: 3,
    id: checked.intent.id,
    identity: checked.intent.identity,
    sourceSnapshot: checked.intent.sourceSnapshot,
    compactedFromVersion: 2
  };
  intent.compactionDigest = compactedIntentDigest(intent);
  return Result.ok({ intent });
}
function validateCompactedIntent(value) {
  const basic = createManualEvidenceSourceIntent(value?.identity, value?.sourceSnapshot);
  if (!basic.ok || !/^[a-f0-9]{64}$/.test(value?.id || "") || value.compactedFromVersion !== 2
    || value.compactionDigest !== compactedIntentDigest(value)) {
    return Result.fail("来源恢复记录无效", { code: "RADAR_SOURCE_INTENT_INVALID" });
  }
  return Result.ok({ intent: {
    version: 3,
    id: value.id,
    identity: basic.intent.identity,
    sourceSnapshot: basic.intent.sourceSnapshot,
    compactedFromVersion: 2,
    compactionDigest: value.compactionDigest
  } });
}
function compactedIntentDigest(value) {
  return createHash("sha256").update(JSON.stringify([
    value.id, value.identity, value.sourceSnapshot, value.compactedFromVersion
  ])).digest("hex");
}
module.exports = {
  compactManualEvidenceSourceIntent,
  createManualEvidenceSourceIntent,
  validateManualEvidenceSourceIntent
};
