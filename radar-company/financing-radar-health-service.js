"use strict";

const { publicationAlerts } = require("../shared/radar-publication-health.js");

function buildFinancingRadarHealth(metrics = {}, latestRun = null, config = {}, at = new Date()) {
  const reasons = config.enabled === "1" && config.autoIngestEnabled !== "0"
    ? publicationAlerts(metrics.publications, "中文").map(({ message, ...alert }) => ({ ...alert, detail: message }))
    : [];
  const runStatus = String(latestRun?.status || "").trim().toLowerCase();
  if (["failed", "error"].includes(runStatus)) {
    reasons.push({ code: "latest_scan_failed", severity: "critical", detail: "最近一次雷达扫描失败。" });
  }

  const latestRunMs = Date.parse(latestRun?.finishedAt || latestRun?.at || latestRun?.startedAt || "");
  const nowMs = toTime(at);
  const intervalMs = positiveNumber(config.intervalHours, 6) * 60 * 60 * 1000;
  if (config.enabled === "1" && Number.isFinite(nowMs)) {
    if (!Number.isFinite(latestRunMs)) {
      reasons.push({ code: "scan_never_completed", severity: "warning", detail: "雷达已启用，但尚无成功扫描记录。" });
    } else if (nowMs - latestRunMs > Math.max(intervalMs * 2, 12 * 60 * 60 * 1000)) {
      reasons.push({ code: "scan_stale", severity: "warning", detail: "雷达扫描已超过两个计划周期未更新。" });
    }
  }

  const active = Math.max(0, Number(metrics.activeCandidates || 0));
  const semanticPending = Math.max(0, Number(metrics.semanticPending || 0));
  if (semanticPending >= 5 && semanticPending >= Math.max(1, Math.ceil(active / 2))) {
    reasons.push({ code: "semantic_backlog_high", severity: "warning", detail: `语义核验积压 ${semanticPending} 条。` });
  }
  if (Number(metrics.recentAutoIngestFailed || 0) > 0) {
    reasons.push({
      code: "recent_terminal_failures_present",
      severity: "warning",
      detail: `最近 24 小时存在 ${metrics.recentAutoIngestFailed} 条终止失败候选。`
    });
  }
  if (Number(metrics.unresolvedTerminalFailures || 0) > 0) {
    reasons.push({ code: "unresolved_terminal_failures", severity: "warning",
      detail: `存在 ${metrics.unresolvedTerminalFailures} 条未解决的终止失败候选；队列为空不代表这些候选已完成。` });
  }
  if (Number(metrics.manualReview || 0) > 0) {
    reasons.push({ code: "manual_review_required", severity: "warning", detail: `存在 ${metrics.manualReview} 条实体或关键事实需人工核验。` });
  }

  return {
    status: reasons.some((item) => item.severity === "critical")
      ? "critical"
      : reasons.length ? "degraded" : "healthy",
    reasons
  };
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function toTime(value) {
  const time = value instanceof Date ? value.getTime() : Date.parse(String(value || ""));
  return Number.isFinite(time) ? time : NaN;
}

module.exports = { buildFinancingRadarHealth };
