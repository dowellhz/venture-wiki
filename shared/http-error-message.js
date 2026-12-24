(function initWikiHttpErrorMessage(global) {
  "use strict";

  function sanitizeHttpErrorMessage(value, options = {}) {
    const status = Number(options.status || 0);
    const maxLength = normalizeMaxLength(options.maxLength);
    const raw = String(value || "").trim();
    const structuredMessage = readStructuredMessage(raw);
    const message = structuredMessage || raw;

    if (status === 524 || /\b524\b|a timeout occurred/i.test(message)) {
      return "请求超时（HTTP 524）：服务器处理时间过长，请稍后重试。";
    }
    if (status === 502) return "上游服务暂时不可用（HTTP 502），请稍后重试。";
    if (status === 503) return "服务暂时不可用（HTTP 503），请稍后重试。";
    if (status === 504) return "上游服务响应超时（HTTP 504），请稍后重试。";

    const cleaned = looksLikeHtml(message)
      ? extractHtmlErrorSummary(message)
      : collapseWhitespace(message);
    if (cleaned) return truncate(cleaned, maxLength);
    return status ? `请求失败（HTTP ${status}）` : "请求失败，请稍后重试。";
  }

  function readStructuredMessage(raw) {
    if (!raw || !/^[{[]/.test(raw)) return "";
    try {
      const payload = JSON.parse(raw);
      return typeof payload?.error === "string"
        ? payload.error
        : (typeof payload?.message === "string" ? payload.message : "");
    } catch {
      return "";
    }
  }

  function looksLikeHtml(value) {
    return /<!doctype\s+html|<html\b|<head\b|<body\b|<title\b|<h1\b/i.test(String(value || ""));
  }

  function extractHtmlErrorSummary(html) {
    const title = readTagText(html, "title");
    const heading = readTagText(html, "h1");
    const summary = [title, heading].filter(Boolean).filter((item, index, list) => list.indexOf(item) === index).join("：");
    return summary ? `远端服务返回错误页：${summary}` : "远端服务返回了无法读取的错误页，请稍后重试。";
  }

  function readTagText(html, tagName) {
    const match = String(html || "").match(new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i"));
    return match ? collapseWhitespace(decodeHtmlEntities(stripTags(match[1]))) : "";
  }

  function stripTags(value) {
    return String(value || "").replace(/<[^>]*>/g, " ");
  }

  function decodeHtmlEntities(value) {
    return String(value || "")
      .replace(/&nbsp;|&#160;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;|&#34;/gi, "\"")
      .replace(/&#39;|&apos;/gi, "'");
  }

  function collapseWhitespace(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function truncate(value, maxLength) {
    const text = String(value || "");
    return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`;
  }

  function normalizeMaxLength(value) {
    const parsed = Number(value || 300);
    return Number.isFinite(parsed) && parsed >= 40 ? Math.floor(parsed) : 300;
  }

  const api = { sanitizeHttpErrorMessage, looksLikeHtml };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiHttpErrorMessage = api;
})(typeof window !== "undefined" ? window : globalThis);
