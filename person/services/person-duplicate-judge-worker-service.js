const { buildDuplicatePersonPairs, summarizeOutputPerson } = require("./person-duplicate-candidate-service.js");
const {
  readPersonDuplicateReviewState,
  writePersonDuplicateReviewRun
} = require("./person-duplicate-review-repository-adapter.js");

function createPersonDuplicateJudgeWorkerService({
  postgresWikiStore,
  judgeService,
  mergeService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  if (!postgresWikiStore) throw new Error("postgresWikiStore is required");
  if (!judgeService?.judgeDuplicatePair) throw new Error("judgeService.judgeDuplicatePair is required");

  async function runOnce(reason = "manual", config = {}) {
    const people = postgresWikiStore.readEntriesByType
      ? await postgresWikiStore.readEntriesByType("人物")
      : (await postgresWikiStore.readClientState())?.entries?.filter((entry) => entry?.type === "人物") || [];
    const previousWorkerState = await readPersonDuplicateReviewState({ store: postgresWikiStore });
    const resolvedReviews = Array.isArray(previousWorkerState.resolvedReviews) ? previousWorkerState.resolvedReviews : [];
    const resolvedPairKeys = new Set(
      resolvedReviews
        .filter((item) => item?.action === "keep_separate")
        .map((item) => buildPairKey(item.leftId, item.rightId))
        .filter(Boolean)
    );
    const historicalPairKeys = new Set((previousWorkerState.results || [])
      .map((item) => item?.pairKey || buildPairKey(item?.left?.id, item?.right?.id)).filter(Boolean));
    const hasUnknownHistoricalUsage = Boolean(previousWorkerState.lastRunAt);
    const pairs = buildDuplicatePersonPairs(people, {
      minSameNameCount: 2,
      maxPairs: config.maxPairs
    }).filter((pair) => !resolvedPairKeys.has(buildPairKey(pair.left?.id, pair.right?.id)));
    const results = [];
    const autoMerged = [];
    const reviewQueue = [];
    const mergeFailures = [];

    for (const pair of pairs) {
      const pairKey = buildPairKey(pair.left?.id, pair.right?.id);
      const decision = await judgeService.judgeDuplicatePair(pair, {
        actor: "person-duplicate-judge-worker",
        historicalUsageUnknown: hasUnknownHistoricalUsage || historicalPairKeys.has(pairKey)
      });
      const item = {
        pairKey,
        left: summarizeOutputPerson(pair.left),
        right: summarizeOutputPerson(pair.right),
        decision
      };
      results.push(item);

      if (shouldAutoApplyDecision(decision, config, pair) && mergeService?.mergeDuplicatePair) {
        const mergeResult = await mergeService.mergeDuplicatePair({
          survivorId: decision.survivorId || pair.left?.id || "",
          duplicateId: chooseDuplicateId(pair, decision),
          decision,
          actor: "person-duplicate-judge-worker",
          dryRun: false
        });
        if (mergeResult?.ok) {
          autoMerged.push({
            ...item,
            mergeResult: summarizeMergeResult(mergeResult)
          });
          continue;
        }
        mergeFailures.push({
          ...item,
          error: mergeResult?.error || "merge failed"
        });
        reviewQueue.push({
          ...item,
          reviewReason: mergeResult?.error || "auto merge failed"
        });
        continue;
      }

      if (shouldQueueForReview(decision, config, pair)) {
        reviewQueue.push({
          ...item,
          reviewReason: decision.recommendedAction === "merge"
            ? (hasPublishedPerson(pair)
              ? "published entity merge requires explicit human confirmation"
              : `confidence ${Number(decision.confidence || 0).toFixed(2)} below auto-apply threshold`)
            : (decision.reason || "needs manual review")
        });
      }
    }

    const summary = buildSummary({ results, autoMerged, reviewQueue, mergeFailures, config });
    const lastRunAt = now();
    const payload = {
      runId: `person_duplicate_run_${String(lastRunAt).replace(/[^0-9]/g, "")}`,
      enabled: config.enabled,
      lastRunAt,
      lastReason: reason,
      intervalMs: config.intervalMs,
      maxPairs: config.maxPairs,
      autoApplyEnabled: Boolean(config.autoApplyEnabled),
      autoApplyThreshold: Number(config.autoApplyThreshold || 0),
      resolvedReviews: resolvedReviews.slice(-Math.max(20, config.storeResultLimit || 100)),
      candidatePairs: pairs.length,
      summary,
      results: results.slice(0, config.storeResultLimit),
      autoMerged: autoMerged.slice(0, config.storeResultLimit),
      reviewQueue: reviewQueue.slice(0, config.storeResultLimit),
      mergeFailures: mergeFailures.slice(0, config.storeResultLimit)
    };
    await writePersonDuplicateReviewRun({ store: postgresWikiStore, payload });
    await appendAuditEvent("person.duplicate_judge_worker.completed", {
      actor: "person-duplicate-judge-worker",
      reason,
      candidatePairs: pairs.length,
      summary
    });
    return payload;
  }

  return {
    runOnce
  };
}

function shouldAutoApplyDecision(decision = {}, config = {}, pair = {}) {
  if (!config.autoApplyEnabled) return false;
  if (hasPublishedPerson(pair)) return false;
  if (decision?.samePerson !== true) return false;
  if (decision?.recommendedAction !== "merge") return false;
  return Number(decision?.confidence || 0) >= Number(config.autoApplyThreshold || 0.9);
}

function shouldQueueForReview(decision = {}, config = {}, pair = {}) {
  if (decision?.recommendedAction === "review") return true;
  if (decision?.samePerson !== true) return false;
  if (decision?.recommendedAction === "merge") {
    if (hasPublishedPerson(pair)) return true;
    return Number(decision?.confidence || 0) < Number(config.autoApplyThreshold || 0.9);
  }
  return false;
}

function hasPublishedPerson(pair = {}) {
  return [pair.left, pair.right].some((person) => ["已发布", "published"].includes(String(person?.status || "").trim()));
}

function chooseDuplicateId(pair = {}, decision = {}) {
  const survivorId = String(decision?.survivorId || "").trim();
  if (survivorId && survivorId === pair.left?.id) return pair.right?.id || "";
  if (survivorId && survivorId === pair.right?.id) return pair.left?.id || "";
  return pair.right?.id || "";
}

function summarizeMergeResult(result = {}) {
  return {
    survivor: result.survivor || null,
    duplicate: result.duplicate || null,
    mergedCompanyCount: Number(result.mergedCompanyCount || 0),
    changedCompanyIds: Array.isArray(result.changedCompanyIds) ? result.changedCompanyIds : []
  };
}

function buildSummary({ results = [], autoMerged = [], reviewQueue = [], mergeFailures = [], config = {} } = {}) {
  return {
    samePerson: results.filter((item) => item.decision?.samePerson).length,
    mergeRecommended: results.filter((item) => item.decision?.recommendedAction === "merge").length,
    reviewRecommended: results.filter((item) => item.decision?.recommendedAction === "review").length,
    keepSeparate: results.filter((item) => item.decision?.recommendedAction === "keep_separate").length,
    highConfidence: results.filter((item) => Number(item.decision?.confidence || 0) >= 0.85).length,
    autoMerged: autoMerged.length,
    queuedForReview: reviewQueue.length,
    mergeFailures: mergeFailures.length,
    autoApplyThreshold: Number(config.autoApplyThreshold || 0)
  };
}

function buildPairKey(leftId = "", rightId = "") {
  const ids = [String(leftId || "").trim(), String(rightId || "").trim()].filter(Boolean).sort();
  return ids.length === 2 ? ids.join("::") : "";
}

module.exports = {
  createPersonDuplicateJudgeWorkerService,
  shouldAutoApplyDecision,
  shouldQueueForReview,
  hasPublishedPerson,
  buildSummary,
  buildPairKey
};
