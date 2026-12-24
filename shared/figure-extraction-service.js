"use strict";
const { markupToText } = require("./markup-text.js");

const { createHash } = require("node:crypto");
const path = require("node:path");

const TRACKING_NAMES = /(?:logo|icon|avatar|favicon|pixel|tracking|spacer|badge|sprite|emoji)/i;
const FIGURE_CAPTION = /^(?:figure|fig\.?|图|表)\s*[\dA-Za-z一二三四五六七八九十.-]*[：:.)、\s-]*/i;

function extractMarkdownFigures(markdown, options = {}) {
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  const figures = [];
  const seen = new Set();
  for (let index = 0; index < lines.length; index += 1) {
    const matches = Array.from(lines[index].matchAll(/!\[([^\]]*)\]\(([^\s)]+)(?:\s+["']([^"']*)["'])?\)/g));
    for (const match of matches) {
      const url = String(match[2] || "").trim();
      const alt = cleanCaption(match[1] || match[3] || "");
      const nearby = findNearbyCaption(lines, index);
      const caption = cleanCaption(alt || nearby);
      if (!isUsefulFigure({ url, caption }, options) || seen.has(url)) continue;
      seen.add(url);
      figures.push({
        id: `figure-${figures.length + 1}`,
        url,
        caption,
        page: parsePageHint(url, nearby),
        sourceUrl: String(options.sourceUrl || "").trim(),
        sourceTitle: String(options.sourceTitle || "").trim()
      });
    }
  }
  return figures.slice(0, Number(options.limit || 40));
}

function isUsefulFigure(figure = {}, options = {}) {
  const url = String(figure.url || "").trim();
  if (!url || /^(?:data:|javascript:)/i.test(url)) return false;
  if (!options.allowRelative && !/^https?:\/\//i.test(url)) return false;
  if (TRACKING_NAMES.test(url)) return false;
  const extension = url.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() || "";
  return ["png", "jpg", "jpeg", "webp", "gif", "svg"].includes(extension);
}

function appendFigureSection(report, figures = []) {
  const usable = figures.filter((figure) => isUsefulFigure(figure, { allowRelative: true }));
  if (!usable.length) return String(report || "").trim();
  const body = usable.map((figure, index) => [
    `## 图 ${index + 1}${figure.caption ? `：${figure.caption}` : ""}`,
    `![${figure.caption || `研究图 ${index + 1}`}](${figure.url})`,
    figure.sourceUrl ? `来源：[${figure.sourceTitle || figure.sourceUrl}](${figure.sourceUrl})${figure.page ? `，第 ${figure.page} 页` : ""}` : ""
  ].filter(Boolean).join("\n\n")).join("\n\n");
  return `${String(report || "").trim()}\n\n# 研究图表\n\n${body}`;
}

async function mirrorRemoteFigures(figures = [], options = {}) {
  const fetchImpl = options.fetchImpl;
  if (typeof fetchImpl !== "function") return { figures, assets: [] };
  const mirrored = [];
  const assets = [];
  for (const figure of figures.slice(0, Number(options.limit || 20))) {
    if (!/^https?:\/\//i.test(String(figure.url || ""))) {
      mirrored.push(figure);
      continue;
    }
    try {
      const response = await fetchImpl(figure.url, { signal: AbortSignal.timeout(Number(options.timeoutMs || 10000)) });
      const mime = String(response.headers?.get?.("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!response.ok || !/^image\/(?:png|jpeg|webp|gif)$/.test(mime)) throw new Error(`image HTTP ${response.status}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.length || buffer.length > Number(options.maxBytes || 10 * 1024 * 1024)) throw new Error("image size rejected");
      const filename = `${createHash("sha256").update(figure.url).digest("hex").slice(0, 16)}${extensionForMime(mime, figure.url)}`;
      const localPath = `assets/figures/${filename}`;
      assets.push({
        path: localPath,
        filename,
        mime,
        size: buffer.length,
        dataBase64: buffer.toString("base64"),
        caption: figure.caption || "",
        page: figure.page || null,
        figureId: figure.id || "",
        sourceUrl: figure.sourceUrl || figure.url
      });
      mirrored.push({ ...figure, originalUrl: figure.url, url: localPath });
    } catch {
      mirrored.push(figure);
    }
  }
  return { figures: mirrored, assets };
}

function extensionForMime(mime, url) {
  const known = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
  return known[mime] || path.extname(String(url || "").split(/[?#]/)[0]) || ".png";
}

function findNearbyCaption(lines, index) {
  for (const offset of [1, -1, 2, -2]) {
    const value = String(lines[index + offset] || "").replace(/^\s*(?:[-*>#]+|\d+[.)])\s*/, "").trim();
    if (value && FIGURE_CAPTION.test(value)) return value;
  }
  return "";
}

function cleanCaption(value) {
  return markupToText(value, "").slice(0, 300);
}

function parsePageHint(url, caption) {
  const match = `${url} ${caption}`.match(/(?:page|页)[-_\s]*(\d{1,4})/i);
  return match ? Number(match[1]) : null;
}

module.exports = { appendFigureSection, extractMarkdownFigures, isUsefulFigure, mirrorRemoteFigures };
