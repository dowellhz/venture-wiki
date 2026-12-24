const { nowIso } = require("../shared/date-utils.js");

function id(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function now() {
  return nowIso();
}

function readPositiveIntEnv(name, fallback, env = process.env) {
  const parsed = Number(env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function isUsCompanyRadarPayload(payload = {}) {
  if (!payload || typeof payload !== "object") return false;
  if (String(payload.sourceType || "").trim() === "US公司雷达") return true;
  if (String(payload.sourceType || "").trim() === "US雷达") return true;
  if (String(payload.channel || "").trim() === "US公司雷达") return true;
  if (String(payload.channel || "").trim() === "US雷达") return true;
  if (String(payload.uploader || "").trim() === "US radar") return true;
  if (String(payload.uploader || "").trim() === "US雷达后台") return true;
  if (String(payload.jobOrigin || "").trim() === "us_company_radar") return true;
  if (String(payload.origin || "").trim() === "us_company_radar") return true;
  return Array.isArray(payload.materials) && payload.materials.some((item) => isUsCompanyRadarPayload(item));
}

module.exports = {
  id,
  isUsCompanyRadarPayload,
  now,
  readPositiveIntEnv
};
