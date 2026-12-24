"use strict";

const { Result } = require("../shared/result.js");

function createMeetingPrepQualityRepairRunner({
  qualityGate,
  qualityRemediation,
  maxAttempts = 3
} = {}) {
  if (typeof qualityGate?.inspect !== "function") {
    throw new Error("meeting-prep quality repair runner requires qualityGate.inspect");
  }
  const attemptLimit = boundedAttempts(maxAttempts);

  async function run(brief = {}, context = {}, options = {}) {
    let currentBrief = brief;
    let currentQuality = qualityGate.inspect(currentBrief);
    let bestBrief = currentBrief;
    let bestQuality = currentQuality;
    const attempts = [];
    const seenStates = new Set([repairStateFingerprint(currentBrief, currentQuality)]);

    while (
      !currentQuality.ok
      && attempts.length < attemptLimit
      && qualityRemediation?.canRepair?.(currentQuality)
    ) {
      const attempt = attempts.length + 1;
      options.onAttempt?.({ attempt, maxAttempts: attemptLimit, quality: currentQuality });
      const repaired = await repairSafely(
        qualityRemediation,
        currentBrief,
        context,
        currentQuality
      );
      if (!repaired.ok) {
        attempts.push(attemptRecord({
          attempt,
          before: currentQuality,
          after: currentQuality,
          status: "failed",
          error: repaired.error
        }));
        if (context.signal?.aborted) break;
        continue;
      }

      const candidateBrief = repaired.brief;
      const candidateQuality = qualityGate.inspect(candidateBrief);
      const fingerprint = repairStateFingerprint(candidateBrief, candidateQuality);
      const repeated = seenStates.has(fingerprint);
      attempts.push(attemptRecord({
        attempt,
        before: currentQuality,
        after: candidateQuality,
        status: candidateQuality.ok ? "passed" : repeated ? "unchanged" : "changed",
        repairedCodes: candidateBrief?.researchTrace?.qualityRepair?.repairedCodes || []
      }));
      currentBrief = candidateBrief;
      currentQuality = candidateQuality;
      if (compareQuality(candidateQuality, bestQuality) >= 0) {
        bestBrief = candidateBrief;
        bestQuality = candidateQuality;
      }
      if (candidateQuality.ok || repeated) break;
      seenStates.add(fingerprint);
    }

    const exhausted = !currentQuality.ok
      && attempts.length >= attemptLimit
      && qualityRemediation?.canRepair?.(currentQuality);
    const resultBrief = currentQuality.ok ? currentBrief : bestBrief;
    const resultQuality = currentQuality.ok ? currentQuality : bestQuality;
    currentBrief = attachRepairTrace(resultBrief, attempts, {
      exhausted,
      maxAttempts: attemptLimit
    });
    return Result.ok({ brief: currentBrief, quality: resultQuality, attempts, exhausted });
  }

  return { run };
}

async function repairSafely(remediation, brief, context, quality) {
  try {
    return await remediation.repair(brief, context, quality);
  } catch (error) {
    return Result.fail(error);
  }
}

function attachRepairTrace(brief, attempts, { exhausted, maxAttempts }) {
  if (!attempts.length) return brief;
  return {
    ...brief,
    researchTrace: {
      ...brief.researchTrace,
      qualityRepair: {
        attempted: true,
        attempts,
        exhausted,
        maxAttempts,
        repairedCodes: [...new Set(attempts.flatMap((attempt) => attempt.repairedCodes || []))]
      }
    }
  };
}

function attemptRecord({
  attempt,
  before,
  after,
  status,
  error = "",
  repairedCodes = []
}) {
  return {
    attempt,
    status,
    beforeScore: Number(before?.score || 0),
    afterScore: Number(after?.score || 0),
    beforeFatalCount: fatalFindingCount(before),
    afterFatalCount: fatalFindingCount(after),
    remainingCodes: findingCodes(after),
    repairedCodes: [...new Set(repairedCodes)],
    ...(error ? { error: String(error) } : {})
  };
}

function repairStateFingerprint(brief = {}, quality = {}) {
  const auditClaims = (brief.personClaimAudit?.claims || []).map((claim) => [
    claim.personName || "",
    claim.status || "",
    claim.text || ""
  ]);
  const materialDocuments = brief.sections?.materialAnalysis?.documents || [];
  return JSON.stringify({
    report: String(brief.researchReportMarkdown || ""),
    auditClaims,
    materialDocuments,
    findings: findingCodes(quality)
  });
}

function fatalFindingCount(quality = {}) {
  return (quality.findings || []).filter((finding) => finding?.severity === "fatal").length;
}

function findingCodes(quality = {}) {
  return (quality.findings || []).map((finding) => finding?.code || "").filter(Boolean).sort();
}

function boundedAttempts(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed)) return 3;
  return Math.max(1, Math.min(parsed, 5));
}

function compareQuality(candidate = {}, current = {}) {
  const fatalDelta = fatalFindingCount(current) - fatalFindingCount(candidate);
  if (fatalDelta) return fatalDelta;
  const scoreDelta = Number(candidate.score || 0) - Number(current.score || 0);
  if (scoreDelta) return scoreDelta;
  return (current.findings || []).length - (candidate.findings || []).length;
}

module.exports = { createMeetingPrepQualityRepairRunner };
