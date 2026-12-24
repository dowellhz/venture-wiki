"use strict";

const { createHash } = require("node:crypto");

function resolveProspectusJobPayload(jobId, payload = {}) {
  const existingId = String(payload.prospectusId || "").trim();
  return {
    ...payload,
    prospectusId: existingId || createProspectusIdFromJobId(jobId)
  };
}

function createProspectusJobIdFromPayload(payload = {}, fallbackJobId = "") {
  const identity = resolveProspectusDocumentIdentity(payload);
  if (!identity) return String(fallbackJobId || "").trim();
  const digest = createHash("sha256").update(identity).digest("hex").slice(0, 24);
  return `job_prospectus_document_${digest}`;
}

function resolveProspectusDocumentIdentity(payload = {}) {
  const contentSha256 = String(payload.contentSha256 || "").trim().toLowerCase();
  if (/^[a-f0-9]{64}$/u.test(contentSha256)) return `sha256:${contentSha256}`;
  const dataBase64 = String(payload.dataBase64 || "");
  if (dataBase64) {
    return `sha256:${createHash("sha256").update(Buffer.from(dataBase64, "base64")).digest("hex")}`;
  }
  const url = normalizeProspectusUrl(payload.url || payload.originalUrl);
  return url ? `url:${url}` : "";
}

function normalizeProspectusUrl(value = "") {
  try {
    const url = new URL(String(value || "").trim());
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"]
      .forEach((key) => url.searchParams.delete(key));
    url.hash = "";
    return url.toString().replace(/\/+$/u, "").toLowerCase();
  } catch {
    return "";
  }
}

function createProspectusIdFromJobId(jobId) {
  const stableJobId = String(jobId || "").trim();
  if (!stableJobId) throw new Error("jobId 不能为空");
  const digest = createHash("sha256").update(stableJobId).digest("hex").slice(0, 24);
  return `prospectus_job_${digest}`;
}

module.exports = {
  createProspectusJobIdFromPayload,
  createProspectusIdFromJobId,
  resolveProspectusDocumentIdentity,
  resolveProspectusJobPayload
};
