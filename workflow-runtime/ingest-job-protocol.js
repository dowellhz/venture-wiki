const crypto = require("node:crypto");

const DEFAULT_ORIGIN = "manual";
const ORIGIN_PRIORITY = {
  manual: 100,
  feishu: 90,
  batch: 70,
  financing_radar: 1,
  us_company_radar: 1,
  system: 50
};

function normalizeIngestJobPayload(payload = {}, meta = {}) {
  const entryType = normalizeEntryType(payload.entryType || payload.type || meta.entryType || "公司");
  const requestedName = normalizeSingleLine(payload.entryName || payload.title || payload.companyName || meta.entryName || "");
  const companyName = entryType === "公司"
    ? normalizeSingleLine(payload.companyName || requestedName)
    : "";
  const entryName = entryType === "公司" ? companyName : requestedName;
  const origin = normalizeOrigin(meta.origin || payload.origin || inferOrigin(payload));
  const next = {
    ...payload,
    origin,
    jobOrigin: origin,
    entryType,
    companyName,
    entryName,
    priority: normalizePriority(payload.priority ?? meta.priority ?? resolveIngestPriority({ ...payload, origin })),
    idempotencyKey: normalizeSingleLine(payload.idempotencyKey || meta.idempotencyKey) ||
      buildIngestIdempotencyKey({ ...payload, origin, entryType, companyName, entryName })
  };
  if (!next.sourceType) next.sourceType = defaultSourceType(next);
  return next;
}

function buildCompanyIngestPayload(input = {}, meta = {}) {
  const companyName = normalizeSingleLine(input.companyName || input.entryName || input.title || "");
  return normalizeIngestJobPayload({
    ...input,
    companyName,
    entryName: companyName,
    entryType: "公司",
    materials: Array.isArray(input.materials) ? input.materials : []
  }, meta);
}

function buildIngestIdempotencyKey(payload = {}) {
  const materialFingerprints = (Array.isArray(payload.materials) ? payload.materials : [])
    .map((material) => [
      normalizeSingleLine(material.title),
      normalizeSingleLine(material.path || material.originalPath),
      normalizeSingleLine(material.version),
      String(material.text || "").slice(0, 240)
    ].join("|"));
  const identity = [
    normalizeOrigin(payload.origin || payload.jobOrigin || inferOrigin(payload)),
    normalizeEntryType(payload.entryType || payload.type || "公司"),
    normalizeSingleLine(payload.companyName || ""),
    normalizeSingleLine(payload.entryName || payload.title || ""),
    normalizeSingleLine(payload.channel || ""),
    normalizeSingleLine(payload.sourceType || ""),
    ...materialFingerprints
  ].join("::");
  return `ingest:${stableHash(identity)}`;
}

function resolveIngestPriority(payload = {}) {
  if (payload.uploader === "融资雷达后台" || payload.channel === "融资雷达" || String(payload.jobId || "").startsWith("job_financing_radar_")) {
    return ORIGIN_PRIORITY.financing_radar;
  }
  if (payload.uploader === "US雷达后台" || payload.channel === "US雷达" || String(payload.jobId || "").startsWith("job_us_company_radar_")) {
    return ORIGIN_PRIORITY.us_company_radar;
  }
  const origin = normalizeOrigin(payload.origin || payload.jobOrigin || inferOrigin(payload));
  return ORIGIN_PRIORITY[origin] ?? ORIGIN_PRIORITY.system;
}

function inferOrigin(payload = {}) {
  if (payload.uploader === "融资雷达后台" || payload.channel === "融资雷达" || String(payload.jobId || "").startsWith("job_financing_radar_")) return "financing_radar";
  if (payload.uploader === "US雷达后台" || payload.channel === "US雷达" || String(payload.jobId || "").startsWith("job_us_company_radar_")) return "us_company_radar";
  if (payload.channel === "飞书" || String(payload.jobId || "").startsWith("job_feishu_")) return "feishu";
  if (payload.channel === "批量导入" || String(payload.jobId || "").startsWith("batch_ingest_item_")) return "batch";
  return DEFAULT_ORIGIN;
}

function normalizeOrigin(value) {
  const normalized = normalizeSingleLine(value).toLowerCase().replace(/[-\s]+/g, "_");
  return Object.prototype.hasOwnProperty.call(ORIGIN_PRIORITY, normalized) ? normalized : DEFAULT_ORIGIN;
}

function normalizeEntryType(value) {
  const normalized = normalizeSingleLine(value || "公司");
  return ["公司", "行业", "人物", "政策法规"].includes(normalized) ? normalized : "公司";
}

function normalizePriority(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return ORIGIN_PRIORITY.system;
  return Math.max(0, Math.min(100, Math.round(number)));
}

function defaultSourceType(payload = {}) {
  if (payload.origin === "financing_radar") return "融资雷达";
  if (payload.origin === "us_company_radar") return "US雷达";
  if (payload.origin === "batch") return "批量导入";
  if (payload.origin === "feishu") return "飞书资料";
  return payload.entryType === "公司" ? "员工上传资料" : "原文资料";
}

function normalizeSingleLine(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function stableHash(value) {
  return crypto.createHash("sha1").update(String(value || "")).digest("hex");
}

module.exports = {
  ORIGIN_PRIORITY,
  buildCompanyIngestPayload,
  buildIngestIdempotencyKey,
  inferOrigin,
  normalizeIngestJobPayload,
  resolveIngestPriority
};
