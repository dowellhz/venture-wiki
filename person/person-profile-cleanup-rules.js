"use strict";

function cleanPublicLinksText(text = "") {
  const lines = String(text || "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const links = [];
  const seen = new Set();
  for (const line of lines) {
    const url = firstUrl(line);
    if (!url) continue;
    const key = url.replace(/[#?].*$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(`${publicLinkLabel(line, url)} · ${url}`);
  }
  return links.length ? links.join("\n") : (lines.some((line) => line === "待补充") ? "待补充" : "");
}

function normalizeCurrentWorkText(text = "") {
  const lines = String(text || "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length || lines.some((line) => /当前任职/.test(line))) return text || "";
  let changed = false;
  const nextLines = lines.map((line, index) => {
    if (index > 0) return line;
    if (!looksLikeCurrentExecutiveRole(line)) return line;
    changed = true;
    return `${line} · 当前任职`;
  });
  return changed ? nextLines.join("\n") : (text || "");
}

function looksLikeCurrentExecutiveRole(line = "") {
  const text = String(line || "").trim();
  if (!text || /当前任职/.test(text)) return false;
  if (/(19|20)\d{2}|至今|曾任|前任|离任|退休|顾问|工程师|负责人/.test(text)) return false;
  return /CEO|首席执行官|创始人|联合创始人|董事长|总裁|法定代表人|Founder|Co-Founder/i.test(text);
}

function publicLinkLabel(line = "", url = "") {
  const raw = String(line || "").replace(url, "").replace(/\s*[·|｜]\s*$/g, "").trim();
  if (isGoodPublicLinkLabel(raw)) return raw;
  return hostnameFromUrl(url) || "公开资料";
}

function isGoodPublicLinkLabel(value = "") {
  const text = String(value || "").trim();
  if (!text || /^https?:\/\//i.test(text) || /^www\./i.test(text)) return false;
  if (text.length > 40) return false;
  if (/[。！？!?；;]/.test(text)) return false;
  return true;
}

function firstUrl(value = "") {
  return String(value || "").match(/https?:\/\/\S+/)?.[0]?.replace(/[),，。；;]+$/g, "") || "";
}

function hostnameFromUrl(url = "") {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function personComparableSnapshot(entry = {}) {
  return {
    summary: entry.summary || "",
    sections: entry.sections || {},
    personProfile: entry.personProfile || {},
    companyIntro: entry.companyIntro || ""
  };
}

function stableJson(value) {
  return JSON.stringify(value, Object.keys(flattenKeys(value)).sort());
}

function flattenKeys(value, result = {}) {
  if (!value || typeof value !== "object") return result;
  for (const [key, item] of Object.entries(value)) {
    result[key] = true;
    if (item && typeof item === "object") flattenKeys(item, result);
  }
  return result;
}

module.exports = {
  cleanPublicLinksText,
  normalizeCurrentWorkText,
  personComparableSnapshot,
  stableJson
};
