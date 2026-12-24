"use strict";

const PRIMARY_SOURCE_TRUSTS = new Set(["uploaded_primary", "official_page"]);
const STRONG_SOURCE_TRUSTS = new Set(["uploaded_primary", "official_page", "media_database"]);
const MEDIA_DATABASE_DOMAINS = [
  "36kr.com",
  "cyzone.cn",
  "innohere.com",
  "pedaily.cn",
  "itjuzi.com",
  "leiphone.com",
  "technode.com",
  "cbinsights.com",
  "pitchbook.com",
  "dealroom.co",
  "tracxn.com"
];
const OFFICIAL_SOURCE_DOMAINS = [
  "gov.cn",
  "sec.gov",
  "hkexnews.hk",
  "hkex.com.hk",
  "sse.com.cn",
  "szse.cn",
  "cninfo.com.cn"
];

function classifyCompanyEvidenceSource(source = {}) {
  const id = String(source.id || source.sourceId || "").toLowerCase();
  const title = String(source.title || source.name || source.sourceTitle || "").toLowerCase();
  const channel = String(source.channel || source.sourceType || source.type || "").toLowerCase();
  const path = String(source.archivePath || source.path || source.originalPath || "").toLowerCase();
  const url = source.url || firstPageUrl(source);
  const host = sourceHost(url);
  if (/^src_current_/.test(id) || /当前正文快照|current snapshot|wiki栏目|wiki section/i.test(`${title}\n${channel}`)) {
    return "current_snapshot";
  }
  if (/upload|uploaded|上传|归档原文|招股书|财报/.test(`${channel}\n${title}\n${path}`) || /\.pdf(?:$|[?#])/i.test(path)) {
    return "uploaded_primary";
  }
  if (isOfficialSourceHost(host) || /官网|官方网站|官方|监管|交易所|公告/.test(`${title}\n${channel}`)) {
    return "official_page";
  }
  if (isMediaDatabaseHost(host) || /36氪|创业邦|动点科技|IT桔子|数据库|媒体|报道|新闻/.test(`${title}\n${channel}`)) {
    return "media_database";
  }
  if (/snippet|summary|search|搜索摘要|联网检索/.test(`${channel}\n${title}`)) {
    return "search_snippet";
  }
  return "unknown";
}

function isStrongCompanyEvidenceTrust(sourceTrust) {
  return STRONG_SOURCE_TRUSTS.has(String(sourceTrust || ""));
}

function hasPrimaryCompanyEvidence(evidence = []) {
  return evidence.some((item) => PRIMARY_SOURCE_TRUSTS.has(item.sourceTrust));
}

function hasOnlyCurrentSnapshotEvidence(evidence = []) {
  return evidence.length > 0 && evidence.every((item) => item.sourceTrust === "current_snapshot");
}

function firstPageUrl(source = {}) {
  return (source.publicPages || []).map((page) => page.url).find(Boolean) || "";
}

function sourceHost(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    return new URL(raw).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function isOfficialSourceHost(host) {
  return Boolean(host) && OFFICIAL_SOURCE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function isMediaDatabaseHost(host) {
  return Boolean(host) && MEDIA_DATABASE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

module.exports = {
  PRIMARY_SOURCE_TRUSTS,
  classifyCompanyEvidenceSource,
  firstPageUrl,
  hasOnlyCurrentSnapshotEvidence,
  hasPrimaryCompanyEvidence,
  isStrongCompanyEvidenceTrust
};
