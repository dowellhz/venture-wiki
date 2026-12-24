"use strict";

const { cleanCell, normalizeCompanyName } = require("./auto-ingest-text-utils.js");

const DEFAULT_RADAR_JOB_HEARTBEAT_STALE_MS = 2 * 60 * 1000;

function collectActiveRadarIngestCompanies(jobs = []) {
  const companies = new Set();
  for (const job of collectActiveRadarIngestJobs(jobs)) {
    const payload = job.payload || {};
    const companyName = normalizeCompanyName(payload.companyName || payload.entryName || "");
    if (companyName) companies.add(companyName);
  }
  return companies;
}

function collectRecentRadarIngestCompanies(jobs = [], maxAgeMs = 24 * 60 * 60 * 1000, nowMs = Date.now()) {
  const companies = new Set();
  const cutoff = Number(nowMs) - Math.max(1, Number(maxAgeMs || 0));
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (!isRadarIngestJob(job)) continue;
    if (!["queued", "running", "completed"].includes(String(job.status || ""))) continue;
    const timestamp = Date.parse(job.updatedAt || job.completedAt || job.startedAt || job.createdAt || "");
    if (Number.isFinite(timestamp) && timestamp < cutoff) continue;
    const payload = job.payload || {};
    const result = job.result || {};
    const companyName = normalizeCompanyName(payload.companyName || payload.entryName || result.companyName || result.entryTitle || "");
    if (companyName) companies.add(companyName);
  }
  return companies;
}

function collectRadarIngestCompanies(jobs = []) {
  const companies = new Set();
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (!isRadarIngestJob(job)) continue;
    if (!["queued", "running", "completed"].includes(String(job.status || ""))) continue;
    const payload = job.payload || {};
    const result = job.result || {};
    const companyName = normalizeCompanyName(payload.companyName || payload.entryName || result.companyName || result.entryTitle || "");
    if (companyName) companies.add(companyName);
  }
  return companies;
}

function compactRadarSourcePages(pages = [], options = {}) {
  const maxPages = readPositiveOption(options.maxPages, 8);
  const maxRawTextChars = readPositiveOption(options.maxRawTextChars, 2500);
  const maxSearchSummaryChars = readPositiveOption(options.maxSearchSummaryChars, 1000);
  const maxTotalRawTextChars = readPositiveOption(options.maxTotalRawTextChars, maxPages * maxRawTextChars);
  const maxTitleChars = readPositiveOption(options.maxTitleChars, 240);
  const maxUrlChars = readPositiveOption(options.maxUrlChars, 1200);
  const compact = [];
  let rawTextBudget = maxTotalRawTextChars;
  for (const page of Array.isArray(pages) ? pages : []) {
    if (compact.length >= maxPages) break;
    const rawText = cleanCell(page?.rawText || "");
    const searchSummary = cleanCell(page?.searchSummary || "");
    const title = cleanCell(page?.title || "");
    const url = cleanCell(page?.url || "");
    if (!rawText && !searchSummary && !title && !url) continue;
    const allowedRawTextChars = Math.max(0, Math.min(maxRawTextChars, rawTextBudget));
    const nextRawText = allowedRawTextChars > 0 ? rawText.slice(0, allowedRawTextChars) : "";
    rawTextBudget -= nextRawText.length;
    compact.push({
      url: url.slice(0, maxUrlChars),
      title: title.slice(0, maxTitleChars),
      query: cleanCell(page?.query || "").slice(0, maxTitleChars),
      sourceProvider: cleanCell(page?.sourceProvider || page?.provider || "").slice(0, 80),
      searchSummary: searchSummary.slice(0, maxSearchSummaryChars),
      rawText: nextRawText,
      fullText: Boolean(page?.fullText && nextRawText.length === rawText.length)
    });
  }
  return compact;
}

function readPositiveOption(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : fallback;
}

function collectActiveRadarIngestJobs(jobs = []) {
  return (Array.isArray(jobs) ? jobs : []).filter((job) => (
    job?.type === "ingest-materials"
    && ["queued", "running"].includes(String(job.status || ""))
    && isRadarIngestJob(job)
  ));
}

function collectCapacityOccupyingRadarIngestJobs(jobs = [], options = {}) {
  return collectActiveRadarIngestJobs(jobs).filter((job) => jobOccupiesRadarIngestCapacity(job, options));
}

function jobOccupiesRadarIngestCapacity(job = {}, options = {}) {
  const status = String(job.status || "");
  if (status === "queued") return true;
  if (status !== "running") return false;
  if (job.shutdownAt) return false;
  const referenceMs = Date.parse(job.heartbeatAt || job.updatedAt || job.startedAt || job.createdAt || "");
  if (!Number.isFinite(referenceMs)) return true;
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const staleMs = readPositiveOption(options.heartbeatStaleMs, DEFAULT_RADAR_JOB_HEARTBEAT_STALE_MS);
  return nowMs - referenceMs <= staleMs;
}

function isRadarIngestJob(job = {}) {
  const payload = job.payload || {};
  return payload.uploader === "融资雷达后台"
    || payload.channel === "融资雷达"
    || String(job.id || "").startsWith("job_financing_radar_");
}

module.exports = {
  collectActiveRadarIngestCompanies,
  collectActiveRadarIngestJobs,
  collectCapacityOccupyingRadarIngestJobs,
  collectRadarIngestCompanies,
  collectRecentRadarIngestCompanies,
  compactRadarSourcePages,
  isRadarIngestJob,
  jobOccupiesRadarIngestCapacity
};
