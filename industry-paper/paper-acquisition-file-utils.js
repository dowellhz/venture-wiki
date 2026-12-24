"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { validatePdfBuffer } = require("../shared/pdf-buffer-validator.js");
const { arxivPdfUrl, hashText, singleLine } = require("./paper-utils.js");

async function readUploadBuffer(input = {}) {
  if (Buffer.isBuffer(input.buffer)) return input.buffer;
  const inline = Buffer.from(String(input.dataBase64 || ""), "base64");
  if (inline.length || !input.stagedPath) return inline;
  try {
    return await fs.readFile(input.stagedPath);
  } catch {
    return Buffer.alloc(0);
  }
}

async function defaultStorePdf({ buffer, filename }) {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const dir = path.join(process.cwd(), "data", "industry-papers", date);
  await fs.mkdir(dir, { recursive: true });
  const safe = sanitizeFilename(filename || "paper.pdf");
  const filePath = path.join(dir, `${Date.now()}-${hashText(buffer, "pdf")}-${safe}`);
  await fs.writeFile(filePath, buffer);
  return { path: filePath, pdfRef: filePath };
}

function sanitizeFilename(value) {
  const name = path.basename(singleLine(value) || "paper.pdf").replace(/[\/\\:*?"<>|]/g, "_");
  return name || "paper.pdf";
}

function filenameFromUrl(value) {
  try {
    const name = path.basename(new URL(value).pathname);
    if (!name || !/\.pdf$/i.test(name)) return "paper.pdf";
    return sanitizeFilename(name);
  } catch {
    return "paper.pdf";
  }
}

function discoverPdfUrl(html, baseUrl) {
  const text = String(html || "");
  const meta = text.match(/<meta[^>]+name=["']citation_pdf_url["'][^>]+content=["']([^"']+)["'][^>]*>/i)
    || text.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']citation_pdf_url["'][^>]*>/i);
  if (meta?.[1]) return new URL(decodeHtml(meta[1]), baseUrl).toString();
  const arxivPdf = arxivPdfUrl(baseUrl);
  if (arxivPdf) return arxivPdf;
  const links = Array.from(text.matchAll(/<a\b[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi));
  for (const [, href, label] of links) {
    const combined = `${href} ${label}`;
    if (/\.pdf(?:[?#]|$)|\bpdf\b/i.test(combined)) return new URL(decodeHtml(href), baseUrl).toString();
  }
  return "";
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

module.exports = {
  readUploadBuffer,
  validatePdfBuffer,
  defaultStorePdf,
  sanitizeFilename,
  filenameFromUrl,
  discoverPdfUrl
};
