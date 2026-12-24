"use strict";

const { publicationAlerts } = require("../shared/radar-publication-health.js");
const { DEFAULT_US_COMPANY_DISCOVERY_SOURCES } = require("./discovery-sources.js");

const DEFAULT_ACTIVE_SOURCE_IDS = new Set([
  ...DEFAULT_US_COMPANY_DISCOVERY_SOURCES
    .filter((source) => source.type !== "search-only")
    .map((source) => source.id),
  "us-company-discovery-search"
]);

function buildDiscoveryHealthAssessment({
  runs = [],
  config = {},
  discoveryMetrics = null,
  sourceHealth = [],
  activeSourceIds = DEFAULT_ACTIVE_SOURCE_IDS
} = {}) {
  const alerts = config.enabled !== "0" && config.autoPublishEnabled !== "0"
    ? publicationAlerts(discoveryMetrics?.publications, "海外") : [];
  const orderedRuns = [...(Array.isArray(runs) ? runs : [])]
    .filter((run) => run?.status === "succeeded")
    .sort((left, right) => runTimestamp(right) - runTimestamp(left));
  const consecutiveZeroNew = countConsecutiveZeroNewRuns(orderedRuns, discoveryMetrics?.latestPublicationAt);
  if (consecutiveZeroNew >= 3) {
    alerts.push({
      code: "consecutive_zero_new_companies",
      severity: consecutiveZeroNew >= 6 ? "critical" : "warning",
      message: `海外雷达已连续 ${consecutiveZeroNew} 轮没有新建公司。`,
      consecutiveRuns: consecutiveZeroNew,
      notify: consecutiveZeroNew === 3 || consecutiveZeroNew === 6
    });
  }

  const extraction = latestExtractionResult(orderedRuns);
  const claimed = Number(extraction?.claimed || 0);
  const rejected = Number(extraction?.rejected || 0);
  const rejectionRate = claimed ? rejected / claimed : 0;
  if (claimed >= 8 && rejectionRate >= 0.8) {
    const previousExtraction = latestExtractionResult(orderedRuns.slice(1));
    const previousClaimed = Number(previousExtraction?.claimed || 0);
    const previousRejectionRate = previousClaimed
      ? Number(previousExtraction?.rejected || 0) / previousClaimed
      : 0;
    alerts.push({
      code: "high_extraction_rejection_rate",
      severity: rejectionRate >= 0.95 ? "critical" : "warning",
      message: `最近一轮结构化抽取排除率为 ${Math.round(rejectionRate * 100)}%（${rejected}/${claimed}）。`,
      claimed,
      rejected,
      rejectionRate,
      notify: previousClaimed < 8 || previousRejectionRate < 0.8
    });
  }

  const rollingExtracted = Number(discoveryMetrics?.extractedLast7d || 0);
  const rollingRejected = Number(discoveryMetrics?.rejectedLast7d || 0);
  const rollingClaimed = rollingExtracted + rollingRejected;
  const rollingRejectionRate = rollingClaimed ? rollingRejected / rollingClaimed : 0;
  if (rollingClaimed >= 32 && rollingRejectionRate >= 0.75) {
    alerts.push({
      code: "sustained_high_extraction_rejection_rate",
      severity: rollingRejectionRate >= 0.9 ? "critical" : "warning",
      message: `最近 7 天结构化抽取排除率为 ${Math.round(rollingRejectionRate * 100)}%（${rollingRejected}/${rollingClaimed}）。`,
      claimed: rollingClaimed,
      rejected: rollingRejected,
      rejectionRate: rollingRejectionRate,
      notify: false
    });
  }

  for (const source of Array.isArray(sourceHealth) ? sourceHealth : []) {
    const sourceId = String(source?.sourceId || "");
    const failures = Number(source?.consecutiveFailures || 0);
    if (!isActiveSource(sourceId, activeSourceIds) || failures < 3) continue;
    alerts.push({
      code: "source_consecutive_failures",
      severity: failures >= 10 ? "critical" : "warning",
      message: `${sourceId} 已连续失败 ${failures} 次${source.lastError ? `：${source.lastError}` : ""}`,
      sourceId,
      consecutiveFailures: failures,
      httpStatus: Number(source.httpStatus || 0),
      notify: failures === 3 || failures === 10
    });
  }

  for (const source of Array.isArray(sourceHealth) ? sourceHealth : []) {
    const sourceId = String(source?.sourceId || "");
    if (!isActiveSource(sourceId, activeSourceIds)) continue;
    const accepted = Math.max(0, Number(source?.acceptedEventCount || 0));
    const rejected = Math.max(0, Number(source?.rejectedEventCount || 0));
    const sample = accepted + rejected;
    const acceptedRate = sample ? accepted / sample : 0;
    if (sample < 50 || acceptedRate >= 0.03) continue;
    alerts.push({
      code: "source_very_low_acceptance_rate",
      severity: "warning",
      message: `${sourceId} 最近样本有效率仅为 ${Math.round(acceptedRate * 100)}%（${accepted}/${sample}）。`,
      sourceId,
      accepted,
      rejected,
      acceptedRate,
      notify: false
    });
  }

  return {
    status: alerts.some((alert) => alert.severity === "critical")
      ? "critical"
      : alerts.length ? "warning" : "healthy",
    consecutiveZeroNew,
    latestPublicationAt: discoveryMetrics?.latestPublicationAt || "",
    publishedLast24h: Number(discoveryMetrics?.publishedLast24h || 0),
    latestRejectionRate: rejectionRate,
    rollingRejectionRate,
    alerts
  };
}

function countConsecutiveZeroNewRuns(runs = [], latestPublicationAt = "") {
  const publicationTime = Date.parse(latestPublicationAt) || 0;
  let count = 0;
  for (const run of runs) {
    if (publicationTime && runTimestamp(run) <= publicationTime) break;
    const created = Object.prototype.hasOwnProperty.call(run, "autoCreated")
      ? Number(run.autoCreated || 0)
      : Number(run.autoPublished || 0);
    if (created > 0) break;
    count += 1;
  }
  return count;
}

function latestExtractionResult(runs = []) {
  for (const run of runs) {
    const result = (Array.isArray(run.sourceResults) ? run.sourceResults : [])
      .find((item) => item?.id === "us-company-discovery-event-extraction");
    if (result) return result;
  }
  return null;
}

function isActiveSource(sourceId, activeSourceIds) {
  if (!sourceId) return false;
  if (activeSourceIds instanceof Set) return activeSourceIds.has(sourceId);
  return (Array.isArray(activeSourceIds) ? activeSourceIds : []).includes(sourceId);
}

function isActiveDiscoverySourceId(sourceId) {
  return isActiveSource(String(sourceId || ""), DEFAULT_ACTIVE_SOURCE_IDS);
}

function runTimestamp(run = {}) {
  return Date.parse(run.finishedAt || run.startedAt || "") || 0;
}

module.exports = {
  DEFAULT_ACTIVE_SOURCE_IDS,
  buildDiscoveryHealthAssessment,
  countConsecutiveZeroNewRuns,
  isActiveDiscoverySourceId
};
