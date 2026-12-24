"use strict";

const crypto = require("node:crypto");
const { Result } = require("../shared/result.js");
const { buildStableId, normalizeSource } = require("./meeting-sum-contract.js");

function createMeetingSumDocumentSourceService({
  documentExtractionService,
  now = () => new Date().toISOString()
} = {}) {
  if (typeof documentExtractionService?.extractFile !== "function") {
    throw new Error("meeting-sum documentExtractionService.extractFile is required");
  }

  async function extract(request = {}) {
    const extracted = await documentExtractionService.extractFile({
      filename: request.filename,
      mime: request.mime || "application/pdf",
      dataBase64: request.dataBase64,
      stagedPath: request.stagedPath,
      preservePdfPages: true,
      preferDoclingText: true,
      extractPdfFigures: false
    });
    if (!extracted?.ok) return Result.fail(extracted?.error || "会议 PDF 解析失败");
    const markdown = String(extracted.markdown || extracted.text || "").trim();
    if (meaningfulLength(markdown) < 200) {
      return Result.fail("会议 PDF 正文过短或严重截断", {
        retainedText: markdown,
        engine: extracted.engine || ""
      });
    }
    const pages = normalizePages(extracted.pages, markdown);
    const sha256 = hashDocument(request, markdown);
    const documentId = buildStableId("meeting_sum_document", [sha256, request.filename]);
    const source = normalizeSource({
      id: documentId,
      sourceType: "user_pdf",
      title: request.filename,
      filename: request.filename,
      publisher: "用户上传会议材料",
      publisherIdentity: "target_company",
      independenceKey: "target_company",
      retrievedAt: now(),
      bodyAvailable: true,
      entityDecision: "accepted"
    }, { now });
    return Result.ok({
      document: {
        id: documentId,
        filename: request.filename,
        mime: request.mime || "application/pdf",
        engine: String(extracted.engine || ""),
        markdown,
        pages,
        pageCount: Number(extracted.pageCount || pages.length || 0) || null,
        stagedPath: String(extracted.stagedPath || request.stagedPath || ""),
        sha256,
        source
      }
    });
  }

  return { extract };
}

function normalizePages(values, markdown = "") {
  const pages = (Array.isArray(values) ? values : []).map((item, index) => ({
    page: positivePage(item?.page || item?.num || index + 1),
    text: String(item?.text || item?.markdown || "").trim()
  })).filter((item) => item.text);
  if (pages.length) return pages;
  const parsed = parsePageHeadings(markdown);
  if (parsed.length) return parsed;
  return [{ page: 1, text: String(markdown || "").trim() }];
}

function parsePageHeadings(markdown = "") {
  const lines = String(markdown || "").split(/\r?\n/);
  const pages = [];
  let current = null;
  for (const line of lines) {
    const match = line.match(/^#{1,6}\s+Page\s+(\d+)\s*$/i);
    if (match) {
      if (current?.text.length) pages.push({ page: current.page, text: current.text.join("\n").trim() });
      current = { page: positivePage(match[1]), text: [] };
      continue;
    }
    if (current) current.text.push(line);
  }
  if (current?.text.length) pages.push({ page: current.page, text: current.text.join("\n").trim() });
  return pages.filter((page) => page.text);
}

function hashDocument(request, markdown) {
  const inline = String(request.dataBase64 || "");
  if (inline) {
    try {
      return crypto.createHash("sha256").update(Buffer.from(inline, "base64")).digest("hex");
    } catch {
      // Fall back to extracted text; malformed base64 will already have failed extraction.
    }
  }
  return crypto.createHash("sha256").update(String(markdown || "")).digest("hex");
}

function meaningfulLength(value) {
  return String(value || "").replace(/\s+/g, "").length;
}

function positivePage(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 1;
}

module.exports = {
  createMeetingSumDocumentSourceService,
  normalizePages,
  parsePageHeadings
};
