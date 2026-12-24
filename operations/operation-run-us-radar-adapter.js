"use strict";

const { buildOperationRunActions } = require("./operation-run-action-builder.js");
const {
  SOURCE,
  compactObject,
  event,
  normalizeState,
  numberOrUndefined,
  operationRun,
  text
} = require("./operation-run-adapters.js");

function adaptUsCompanyRadarRuns(status = {}) {
  const radar = status.usCompanyRadar || status.radar || status;
  return (Array.isArray(radar.runs) ? radar.runs : []).map((run) => {
    const state = normalizeState(run.status);
    const message = usCompanyRadarMessage(run);
    return operationRun({
      source: SOURCE.US_COMPANY_RADAR,
      nativeId: text(run.id),
      kind: "radar_scan",
      type: "us-company-radar",
      title: `海外融资雷达 · ${scanReasonLabel(run.reason)}`,
      state,
      outcome: state === "failed" ? "execution_failed" : state === "completed" ? "completed" : "",
      blocking: state === "failed",
      message,
      startedAt: run.startedAt,
      updatedAt: run.finishedAt || run.startedAt,
      finishedAt: run.finishedAt,
      progress: {},
      events: [event({
        at: run.finishedAt || run.startedAt,
        stage: "us-radar-scan",
        status: state,
        message
      })],
      actions: buildOperationRunActions({ sourceView: "us-radar" }),
      metrics: compactObject({
        found: numberOrUndefined(run.found),
        stored: numberOrUndefined(run.stored),
        enriched: numberOrUndefined(run.enriched),
        ...(run.processingMode === "queued" ? {} : {
          autoLinked: numberOrUndefined(run.autoLinked),
          autoPublished: numberOrUndefined(run.autoPublished)
        })
      })
    });
  });
}

function usCompanyRadarMessage(run = {}) {
  if (normalizeState(run.status) === "failed") {
    return text(run.error || run.reason) || "海外融资雷达扫描失败";
  }
  if (normalizeState(run.status) === "running") return "海外融资雷达正在扫描";
  if (normalizeState(run.status) === "queued") return "海外融资雷达等待扫描";
  if (run.processingMode === "queued") return `发现 ${count(run.found)} 条候选，入库由后台处理`;
  return `发现 ${count(run.found)} 条候选，本轮自动链接 ${count(run.autoLinked)} 条，自动入库 ${count(run.autoPublished)} 条`;
}

function scanReasonLabel(value) {
  return {
    schedule: "计划扫描",
    manual: "手动扫描",
    startup: "启动扫描"
  }[text(value)] || text(value) || "扫描";
}

function count(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

module.exports = {
  adaptUsCompanyRadarRuns,
  usCompanyRadarMessage
};
