"use strict";

const { hasFinancingHeadlineNoise } = require("../shared-company/financing-headline-policy.js");

function getInvalidIngestWorkerJobReason(job = {}) {
  const payload = job.payload || {};
  const companyName = cleanCell(payload.entryName || payload.companyName || payload.nameEn || payload.title);
  if (!companyName || !hasFinancingHeadlineNoise(companyName)) return "";
  if (isFinancingRadarIngestJob(job, payload) || isCompanyCeoEnrichmentJob(job, payload)) {
    return `拒绝恢复错误任务：公司名「${companyName}」像融资新闻标题，不是可直接入库的公司主体。`;
  }
  return "";
}

function isFinancingRadarIngestJob(job = {}, payload = {}) {
  if (String(job.type || "") !== "ingest-materials") return false;
  const values = [payload.origin, payload.jobOrigin, payload.channel, payload.uploader, payload.sourceType]
    .map((value) => cleanCell(value));
  return values.some((value) => value === "financing_radar" || value === "融资雷达" || value === "融资雷达后台");
}

function isCompanyCeoEnrichmentJob(job = {}, payload = {}) {
  if (!["person-ceo-enrichment", "person-enrichment"].includes(String(job.type || ""))) return false;
  return cleanCell(payload.source) === "company-ceo-ingest";
}

function cleanCell(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  getInvalidIngestWorkerJobReason
};
