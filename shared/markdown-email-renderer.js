"use strict";

function renderMarkdownEmailHtml({ title = "报告", markdown = "" } = {}) {
  const htmlLines = String(markdown || "").split("\n").map(renderMarkdownLineToHtml);
  return [
    "<!doctype html>",
    "<html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">",
    `<title>${escapeHtml(title)}</title>`,
    "<style>body{margin:0;padding:0;background:#f6f8fb;color:#172033;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;line-height:1.55}.wrap{max-width:760px;margin:0 auto;padding:28px 18px}.content{background:#fff;border:1px solid #d9e2f2;border-radius:8px;padding:28px}h1{font-size:24px;line-height:1.25;margin:0 0 12px}h2{font-size:18px;margin:28px 0 10px;border-top:1px solid #e5ebf5;padding-top:18px}h3{font-size:15px;margin:18px 0 8px}p{margin:8px 0}ul,ol{padding-left:22px;margin:8px 0}li{margin:5px 0}a{color:#1f5fbf}</style>",
    "</head><body><div class=\"wrap\"><div class=\"content\">",
    ...htmlLines,
    "</div></div></body></html>"
  ].join("\n");
}

function renderMarkdownLineToHtml(line) {
  if (!line.trim()) return "";
  if (line.startsWith("# ")) return `<h1>${escapeHtml(line.slice(2))}</h1>`;
  if (line.startsWith("## ")) return `<h2>${escapeHtml(line.slice(3))}</h2>`;
  if (line.startsWith("### ")) return `<h3>${escapeHtml(line.slice(4))}</h3>`;
  if (line.startsWith("- ")) return `<ul><li>${linkify(escapeHtml(line.slice(2)))}</li></ul>`;
  if (/^\d+\.\s/.test(line)) return `<ol><li>${linkify(escapeHtml(line.replace(/^\d+\.\s/, "")))}</li></ol>`;
  return `<p>${linkify(escapeHtml(line))}</p>`;
}

function linkify(value = "") {
  return value.replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`);
}

function escapeHtml(value = "") {
  return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

module.exports = { renderMarkdownEmailHtml };
