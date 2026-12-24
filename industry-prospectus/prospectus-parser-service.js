"use strict";

const { Result } = require("../shared/result.js");
const {
  normalizeDocumentText,
  singleLine,
  clipDocumentText
} = require("../shared/document-analysis-utils.js");
const { buildProspectusDocumentMap } = require("./prospectus-document-map-service.js");
const { extractProspectusCompanyIdentity } = require("./prospectus-company-identity-service.js");
const { inferProspectusMarket } = require("./prospectus-market-service.js");

function createProspectusParserService({
  documentExtractionService,
  prospectusPdfExtractionService = null,
  companyIdentityResolutionService = null,
  doclingTimeoutMs = 30 * 60 * 1000
} = {}) {
  async function parseProspectus(input = {}, context = {}) {
    if (!prospectusPdfExtractionService?.extractPdf && !documentExtractionService?.extractFile) return Result.fail("招股书 PDF 解析服务不可用");
    const extractionInput = {
      filename: input.filename || "prospectus.pdf",
      mime: "application/pdf",
      stagedPath: input.stagedPath,
      dataBase64: input.dataBase64 || (Buffer.isBuffer(input.buffer) ? input.buffer.toString("base64") : ""),
      preservePdfPages: true,
      preferDoclingText: true,
      forceFullPageOcr: true,
      extractPdfFigures: false,
      doclingTimeoutMs
    };
    const extraction = prospectusPdfExtractionService?.extractPdf
      ? await prospectusPdfExtractionService.extractPdf(extractionInput, context)
      : await documentExtractionService.extractFile(extractionInput);
    if (!extraction?.ok) return Result.fail(extraction?.error || "招股书 PDF 无法解析");
    const text = normalizeDocumentText(extraction.markdown || extraction.text);
    const pages = splitProspectusPages(text);
    const identity = await resolveProspectusCompanyIdentity({
      input,
      pages,
      companyIdentityResolutionService,
      context
    });
    const metadata = buildProspectusMetadata(input, extraction, pages, identity);
    const extractionQuality = inspectProspectusExtractionQuality({ text, pages, metadata, extraction });
    if (!extractionQuality.ok) {
      return Result.fail(`招股书解析质量不足：${extractionQuality.reason}`, {
        code: "prospectus_extraction_quality_failed",
        extractionQuality
      });
    }
    const parsedPayload = {
      text,
      textPreview: clipDocumentText(text, 2400),
      pages,
      pageCount: Number(extraction.pageCount || pages.length || 0) || null,
      engine: extraction.engine || "",
      metadata,
      extractionQuality,
      documentMap: buildProspectusDocumentMap(pages),
      ocr: extraction.ocr || {}
    };
    if (!metadata.companyName) {
      return Result.fail("无法从招股书正文识别公司名称，请填写公司名称后重试", {
        code: "prospectus_company_identity_unresolved",
        ...parsedPayload
      });
    }
    return Result.ok(parsedPayload);
  }

  return { parseProspectus, splitProspectusPages, inspectProspectusExtractionQuality };
}

function splitProspectusPages(value = "") {
  const text = normalizeDocumentText(value);
  const matches = Array.from(text.matchAll(/^## Page\s+(\d+)\s*$/gim));
  if (!matches.length) return chunkAsSyntheticPages(text);
  return matches.map((match, index) => {
    const start = match.index + match[0].length;
    const end = matches[index + 1]?.index ?? text.length;
    const pageText = text.slice(start, end).trim();
    return { page: Number(match[1]), text: pageText, synthetic: false };
  }).filter((page) => page.text);
}

function chunkAsSyntheticPages(text = "") {
  const pages = [];
  const size = 5000;
  for (let offset = 0; offset < text.length; offset += size) {
    const pageText = text.slice(offset, offset + size).trim();
    if (pageText) pages.push({ page: pages.length + 1, text: pageText, synthetic: true });
  }
  return pages;
}

function buildProspectusMetadata(input, extraction, pages, resolvedIdentity = null) {
  const firstPages = pages.slice(0, 18).map((page) => page.text).join("\n");
  const submittedCompanyName = singleLine(input.companyName || input.title || "");
  const identity = resolvedIdentity || extractProspectusCompanyIdentity(pages, submittedCompanyName, inferCompanyName(firstPages));
  const market = inferProspectusMarket({
    text: firstPages,
    originalUrl: input.originalUrl || input.url,
    submittedMarket: input.market
  });
  return {
    ...identity,
    submittedCompanyName,
    market: market.code,
    marketLabel: market.marketLabel,
    listingVenue: market.venueLabel,
    marketEvidence: market.evidence,
    documentVersion: singleLine(input.documentVersion || inferDocumentVersion(firstPages)),
    filingDate: singleLine(input.filingDate || inferFilingDate(firstPages, input.filename)),
    analysisAsOf: singleLine(input.analysisAsOf || new Date().toISOString().slice(0, 10)),
    filename: singleLine(input.filename || "prospectus.pdf"),
    pageCount: Number(extraction.pageCount || pages.length || 0) || null,
    extractionEngine: extraction.engine || "",
    originalUrl: singleLine(input.originalUrl || input.url || "")
  };
}

async function resolveProspectusCompanyIdentity({
  input = {},
  pages = [],
  companyIdentityResolutionService = null,
  context = {}
} = {}) {
  const firstPages = pages.slice(0, 18).map((page) => page.text).join("\n");
  const submittedName = singleLine(input.companyName || input.title || "");
  const contentFallbackName = inferCompanyName(firstPages);
  if (!companyIdentityResolutionService?.resolveIdentity) {
    return extractProspectusCompanyIdentity(pages, submittedName, contentFallbackName);
  }
  const resolved = await companyIdentityResolutionService.resolveIdentity({
    pages,
    submittedName,
    contentFallbackName,
    prospectusId: input.prospectusId || ""
  }, context);
  return resolved?.ok && resolved.identity
    ? resolved.identity
    : extractProspectusCompanyIdentity(pages, submittedName, contentFallbackName);
}

function inspectProspectusExtractionQuality({ text = "", pages = [], metadata = {}, extraction = {} } = {}) {
  const meaningful = String(text || "").replace(/\s+/g, "");
  const cjkCount = (meaningful.match(/[\u3400-\u9fff]/g) || []).length;
  const cjkRatio = meaningful.length ? cjkCount / meaningful.length : 0;
  const syntheticPages = pages.filter((page) => page.synthetic).length;
  const reportedPages = Number(extraction.pageCount || metadata.pageCount || pages.length || 0);
  const pageCoverage = reportedPages ? Math.min(1, pages.length / reportedPages) : (pages.length ? 1 : 0);
  const expectsChinese = typeof extraction.language?.expectsChinese === "boolean"
    ? extraction.language.expectsChinese
    : (/[\u3400-\u9fff]/u.test(metadata.companyName || "") || /_c\.pdf$/i.test(metadata.filename || ""));
  const reasons = [];
  if (meaningful.length < 15000) reasons.push("可用正文少于 15000 字符");
  if (pages.length < 8) reasons.push("可用分页少于 8 页");
  if (reportedPages >= 20 && pageCoverage < 0.65) reasons.push(`分页覆盖率仅 ${Math.round(pageCoverage * 100)}%`);
  if (expectsChinese && cjkRatio < 0.05) reasons.push("中文文本层明显缺失，需要 OCR/视觉解析");
  if (syntheticPages === pages.length && reportedPages >= 20) reasons.push("未保留真实页码映射");
  return {
    ok: reasons.length === 0,
    reason: reasons.join("；"),
    textChars: meaningful.length,
    cjkRatio,
    pageCount: reportedPages || pages.length,
    parsedPages: pages.length,
    pageCoverage,
    syntheticPages,
    engine: extraction.engine || "",
    fallbackTextEngine: extraction.fallbackTextEngine || ""
  };
}

function inferCompanyName(text = "", filename = "") {
  const lines = normalizeDocumentText(text).split("\n").map(singleLine).filter(Boolean);
  const candidate = lines.find((line) => /(?:有限公司|Limited|Ltd\.)/i.test(line) && line.length <= 160);
  return candidate || singleLine(filename).replace(/\.pdf$/i, "");
}

function inferDocumentVersion(text = "") {
  if (/聆讯后资料集|post hearing information pack|PHIP/i.test(text)) return "聆讯后资料集";
  if (/application proof|申请版本|上市申请版本/i.test(text)) return "申请版本";
  if (/global offering|全球发售|正式招股章程|prospectus/i.test(text)) return "正式招股书";
  return "待核验版本";
}

function inferFilingDate(text = "", filename = "") {
  const hkexFilenameDate = String(filename || "").match(/(?:^|\/)sehk(\d{2})(\d{2})(\d{2})\d*/i);
  if (hkexFilenameDate) return `20${hkexFilenameDate[1]}-${hkexFilenameDate[2]}-${hkexFilenameDate[3]}`;
  const match = String(text || "").match(/\b(20\d{2})[年\-/. ]+(0?[1-9]|1[0-2])[月\-/. ]+(0?[1-9]|[12]\d|3[01])日?\b/);
  return match ? `${match[1]}-${String(match[2]).padStart(2, "0")}-${String(match[3]).padStart(2, "0")}` : "";
}

module.exports = {
  createProspectusParserService,
  splitProspectusPages,
  inspectProspectusExtractionQuality,
  buildProspectusMetadata,
  inferDocumentVersion,
  inferFilingDate
};
