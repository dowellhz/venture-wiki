const { normalizeText } = require("./candidate-utils.js");

function parseRssItems(xml) {
  const text = String(xml || "");
  const itemBlocks = [...text.matchAll(/<item\b[\s\S]*?<\/item>/gi)].map((match) => match[0]);
  const entryBlocks = itemBlocks.length ? itemBlocks : [...text.matchAll(/<entry\b[\s\S]*?<\/entry>/gi)].map((match) => match[0]);
  return entryBlocks.map((block) => ({
    title: decodeXml(readXmlField(block, "title")),
    link: decodeXml(readRssLink(block)),
    summary: stripHtml(decodeXml(readXmlField(block, "description") || readXmlField(block, "summary") || readXmlField(block, "content:encoded"))),
    publishedAt: normalizeDate(readXmlField(block, "pubDate") || readXmlField(block, "published") || readXmlField(block, "updated"))
  })).filter((item) => item.title || item.link);
}

function parseWordpressJsonItems(value) {
  const rows = JSON.parse(value);
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => ({
    title: stripHtml(decodeXml(row?.title?.rendered || row?.title || "")),
    link: row?.link || "",
    summary: stripHtml(decodeXml(row?.excerpt?.rendered || row?.content?.rendered || "")),
    publishedAt: normalizeDate(row?.date_gmt || row?.date || row?.modified_gmt || "")
  })).filter((item) => item.title || item.link);
}

function searchPageToItem(page = {}) {
  const item = {
    title: page.title || page.name || "",
    link: page.url || page.link || "",
    summary: page.snippet || page.description || page.searchSummary || page.rawText || page.text || page.content || "",
    publishedAt: page.publishedAt || page.date || inferPublishedAtFromSearchPage(page)
  };
  const queryKey = page.queryKey || page.key || "";
  if (queryKey) item.queryKey = queryKey;
  if (page.query) item.query = page.query;
  return item;
}

function inferPublishedAtFromSearchPage(page = {}) {
  const text = [page.publishedAt, page.date, page.url, page.link, page.title, page.searchSummary, page.snippet].filter(Boolean).join(" ");
  const slashDate = text.match(/\b(20\d{2})[/-](0?[1-9]|1[0-2])[/-](0?[1-9]|[12]\d|3[01])\b/);
  if (slashDate) return normalizeDate(`${slashDate[1]}-${slashDate[2].padStart(2, "0")}-${slashDate[3].padStart(2, "0")}T00:00:00Z`);
  const monthDate = text.match(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+([0-3]?\d),?\s+(20\d{2})\b/i);
  if (monthDate) return normalizeDate(`${monthDate[1]} ${monthDate[2]}, ${monthDate[3]}`);
  return "";
}

function isWithinLookback(dateValue, lookbackDays, nowValue) {
  const ms = Date.parse(dateValue || "");
  if (!Number.isFinite(ms)) return true;
  const nowMs = Date.parse(nowValue) || Date.now();
  return ms >= nowMs - lookbackDays * 24 * 60 * 60 * 1000 && ms <= nowMs + 24 * 60 * 60 * 1000;
}

function isWithinSearchLookback(item = {}, lookbackDays, nowValue, config = {}) {
  const publishedAt = item.publishedAt || "";
  const requireDate = String(config.discoverySearchRequirePublishedAt ?? "0") !== "0";
  if (!publishedAt && requireDate) return false;
  return isWithinLookback(publishedAt, lookbackDays, nowValue);
}

function readXmlField(block, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(block || "").match(new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`, "i"));
  return match?.[1]?.replace(/^<!\[CDATA\[|\]\]>$/g, "").trim() || "";
}

function readRssLink(block) {
  const linkField = readXmlField(block, "link");
  if (linkField) return linkField;
  const atom = String(block || "").match(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/i);
  return atom?.[1] || "";
}

function decodeXml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function stripHtml(value) {
  return normalizeText(String(value || "").replace(/<[^>]+>/g, " "));
}

function normalizeDate(value) {
  const ms = Date.parse(String(value || ""));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

module.exports = {
  inferPublishedAtFromSearchPage,
  isWithinLookback,
  isWithinSearchLookback,
  parseRssItems,
  parseWordpressJsonItems,
  searchPageToItem
};
