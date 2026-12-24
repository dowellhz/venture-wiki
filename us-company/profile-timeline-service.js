const { formatDateOnly } = require("./profile-core-sections.js");

function buildUsCompanyTimeline(company = {}, { versions = [] } = {}) {
  const versionTimeline = buildUsCompanyVersionTimeline(versions.length ? versions : company.versions);
  if (versionTimeline.length) return versionTimeline;
  const rows = [];
  addTimelineEvent(rows, company.discoveredAt || company.firstSeenAt, "雷达发现公司信息");
  addTimelineEvent(rows, company.createdAt, "公司信息创建");
  if (company.enrichmentStatus === "succeeded") addTimelineEvent(rows, company.enrichedAt || company.updatedAt, "自动富集完成");
  addTimelineEvent(rows, company.ingestCompletedAt || company.publishedAt, "US 公司条目生成");
  addTimelineEvent(rows, company.updatedAt, "公司信息更新");
  return dedupeTimeline(rows)
    .sort((a, b) => timelineTime(a.rawDate) - timelineTime(b.rawDate))
    .map(({ rawDate, ...item }) => item)
    .slice(0, 20);
}

function buildUsCompanyVersionTimeline(versions = []) {
  const rows = [];
  for (const version of Array.isArray(versions) ? versions : []) {
    const createdAt = version?.createdAt || version?.created_at || version?.at || "";
    if (!createdAt) continue;
    const versionNo = Number(version.versionNo || version.version_no || 0) || "";
    const reason = cleanSentence(version.reason || version.source || "版本生成");
    addTimelineEvent(rows, createdAt, `${versionNo ? `v${versionNo}：` : ""}${reason || "版本生成"}`);
  }
  return dedupeTimeline(rows)
    .sort((a, b) => timelineTime(a.rawDate) - timelineTime(b.rawDate))
    .map(({ rawDate, ...item }) => item)
    .slice(0, 50);
}

function cleanSentence(value = "") {
  return String(value || "").replace(/\s+/g, " ").replace(/^[\s,;:：，。.-]+|[\s,;:：，。.-]+$/g, "").trim();
}

function addTimelineEvent(rows = [], value = "", text = "") {
  if (!value || !text) return;
  rows.push({ rawDate: value, date: formatTimelineTime(value), text });
}

function dedupeTimeline(rows = []) {
  const seen = new Set();
  return rows.filter((item) => {
    const key = `${item.date}|${item.text}`;
    if (!item.date && !item.text) return false;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function timelineTime(value = "") {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : Number.MAX_SAFE_INTEGER;
}

function formatTimelineTime(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  const timestamp = Date.parse(text);
  if (!Number.isFinite(timestamp)) return formatDateOnly(text);
  return new Date(timestamp).toISOString().slice(0, 16).replace("T", " ");
}

function formatStandardTime(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  const timestamp = Date.parse(text);
  if (!Number.isFinite(timestamp) || !/[T:]/.test(text)) return text;
  const date = new Date(timestamp);
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} UTC`;
}

module.exports = { buildUsCompanyTimeline, formatStandardTime };
