"use strict";

function sanitizeErrorMessage(value, maxLength = 300) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (/<!doctype\s+html|<html[\s>]/i.test(text)) {
    const title = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
    const heading = text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
    const plain = stripHtml(title || heading || text);
    if (/502|bad gateway/i.test(plain || text)) {
      return "远端服务返回 502 Bad Gateway，请检查 Open Deep Research 搜索目标或反向代理状态";
    }
    return plain ? `远端服务返回 HTML 错误页：${plain.slice(0, maxLength)}` : "远端服务返回 HTML 错误页";
  }
  return stripHtml(text).replace(/\s+/g, " ").slice(0, maxLength);
}

function stripHtml(value) {
  return String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

module.exports = {
  sanitizeErrorMessage,
  stripHtml
};
