"use strict";

const { Result } = require("../shared/result.js");
const { arxivPdfDownloadUrls, arxivPdfUrl, normalizeUrl } = require("./paper-utils.js");
const { DEFAULT_MAX_BYTES } = require("./paper-acquisition-constants.js");
const {
  downloadFirstPdfUrl,
  fetchWithLimits,
  defaultCurlDownload,
  isPdfResponse,
  isHtmlResponse
} = require("./paper-acquisition-download-service.js");
const {
  readUploadBuffer,
  validatePdfBuffer,
  defaultStorePdf,
  sanitizeFilename,
  filenameFromUrl,
  discoverPdfUrl
} = require("./paper-acquisition-file-utils.js");
const {
  assertSafePublicUrl,
  defaultResolveHostname,
  isPrivateAddress
} = require("./paper-acquisition-url-safety.js");

function createPaperAcquisitionService({
  fetcher = globalThis.fetch,
  resolveHostname = defaultResolveHostname,
  storePdf = defaultStorePdf,
  logger = null,
  curlDownload = defaultCurlDownload,
  preferCurlForArxiv = false,
  maxBytes = DEFAULT_MAX_BYTES,
  timeoutMs = 30000,
  arxivTimeoutMs = 300000,
  retryAttempts = 2,
  arxivRetryAttempts = 1,
  retryDelayMs = 1000,
  maxRedirects = 5,
  readUpload = readUploadBuffer
} = {}) {
  async function acquire(input = {}, context = {}) {
    const sourceType = String(input.sourceType || (input.url ? "url" : "upload")).trim();
    if (sourceType === "upload") return acquireUploadedPdf(input);
    if (sourceType === "url" || input.url) return acquireUrlPdf(input, context);
    return Result.fail("论文提交方式无效");
  }

  async function acquireUploadedPdf(input = {}) {
    const filename = sanitizeFilename(input.filename || "paper.pdf");
    const buffer = await readUpload(input);
    const validation = validatePdfBuffer(buffer, { maxBytes });
    if (!validation.ok) return validation;
    const reusablePath = String(input.stagedPath || input.pdfRef || "");
    if (reusablePath && !input.dataBase64 && !Buffer.isBuffer(input.buffer)) {
      return Result.ok({
        sourceType: "upload",
        filename,
        mime: "application/pdf",
        size: buffer.length,
        pdfRef: String(input.pdfRef || reusablePath),
        stagedPath: reusablePath,
        buffer,
        originalUrl: String(input.originalUrl || "")
      });
    }
    const stored = await storePdf({ buffer, filename, sourceType: "upload", originalUrl: "" });
    return Result.ok({
      sourceType: "upload",
      filename,
      mime: "application/pdf",
      size: buffer.length,
      pdfRef: stored.pdfRef || stored.path || "",
      stagedPath: stored.stagedPath || stored.path || "",
      buffer,
      originalUrl: ""
    });
  }

  async function acquireUrlPdf(input = {}, context = {}) {
    const originalUrl = normalizeUrl(input.url);
    if (!originalUrl) return Result.fail("论文 URL 无效");
    const safe = await assertSafePublicUrl(originalUrl, { resolveHostname, timeoutMs });
    if (!safe.ok) return safe;

    const arxivPdf = arxivPdfUrl(originalUrl);
    if (arxivPdf && arxivPdf !== originalUrl) {
      return downloadArxivPdf(originalUrl, context);
    }

    const fetched = await fetchWithLimits(originalUrl, fetchOptions({ context, timeoutMs, retryAttempts }));
    if (!fetched.ok) return fetched;
    if (isPdfResponse(fetched)) return storeFetchedPdf(fetched, { originalUrl, sourceType: "url" });
    if (!isHtmlResponse(fetched)) return Result.fail(`URL 未返回 PDF：${fetched.mime || "未知类型"}`);

    const discoveredUrl = discoverPdfUrl(fetched.text, fetched.url);
    if (!discoveredUrl) return Result.fail("URL 页面未发现明确 PDF 链接");
    const safeDiscovered = await assertSafePublicUrl(discoveredUrl, { resolveHostname, timeoutMs });
    if (!safeDiscovered.ok) return safeDiscovered;
    return downloadDiscoveredPdf(discoveredUrl, originalUrl, context);
  }

  function downloadArxivPdf(originalUrl, context = {}) {
    return downloadFirstPdfUrl(downloadOptions({
      pdfUrls: arxivPdfDownloadUrls(originalUrl),
      originalUrl,
      sourceType: "arxiv",
      context,
      timeoutMs: arxivTimeoutMs,
      retryAttempts: arxivRetryAttempts
    }));
  }

  function downloadDiscoveredPdf(discoveredUrl, originalUrl, context = {}) {
    const discoveredArxivUrls = arxivPdfDownloadUrls(discoveredUrl);
    return downloadFirstPdfUrl(downloadOptions({
      pdfUrls: discoveredArxivUrls.length ? discoveredArxivUrls : [discoveredUrl],
      originalUrl,
      sourceType: discoveredArxivUrls.length ? "arxiv" : "discovered_pdf",
      context,
      timeoutMs: discoveredArxivUrls.length ? arxivTimeoutMs : timeoutMs,
      retryAttempts: discoveredArxivUrls.length ? arxivRetryAttempts : retryAttempts
    }));
  }

  async function storeFetchedPdf(fetched, { originalUrl, sourceType }) {
    const validation = validatePdfBuffer(fetched.buffer, { maxBytes });
    if (!validation.ok) return validation;
    const filename = filenameFromUrl(fetched.url) || "paper.pdf";
    const stored = await storePdf({ buffer: fetched.buffer, filename, sourceType, originalUrl });
    return Result.ok({
      sourceType: fetched.url === originalUrl ? sourceType : "discovered_pdf",
      filename,
      mime: fetched.mime || "application/pdf",
      size: fetched.buffer.length,
      pdfRef: stored.pdfRef || stored.path || "",
      stagedPath: stored.stagedPath || stored.path || "",
      buffer: fetched.buffer,
      originalUrl,
      resolvedUrl: fetched.url
    });
  }

  function fetchOptions({ context, timeoutMs: requestTimeoutMs, retryAttempts: requestRetryAttempts }) {
    return {
      fetcher,
      maxBytes,
      timeoutMs: requestTimeoutMs,
      retryAttempts: requestRetryAttempts,
      retryDelayMs,
      maxRedirects,
      resolveHostname,
      context,
      logger
    };
  }

  function downloadOptions({ pdfUrls, originalUrl, sourceType, context, timeoutMs: requestTimeoutMs, retryAttempts: requestRetryAttempts }) {
    return {
      pdfUrls,
      originalUrl,
      sourceType,
      ...fetchOptions({ context, timeoutMs: requestTimeoutMs, retryAttempts: requestRetryAttempts }),
      storePdf,
      curlDownload,
      preferCurlForArxiv
    };
  }

  return { acquire, acquireUploadedPdf, acquireUrlPdf, discoverPdfUrl, assertSafePublicUrl };
}

module.exports = {
  createPaperAcquisitionService,
  validatePdfBuffer,
  discoverPdfUrl,
  assertSafePublicUrl,
  isPrivateAddress
};
