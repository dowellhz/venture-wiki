"use strict";

const { spawn } = require("node:child_process");
const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { singleLine } = require("./paper-utils.js");
const { DEFAULT_MAX_BYTES } = require("./paper-acquisition-constants.js");
const { assertSafePublicUrl } = require("./paper-acquisition-url-safety.js");
const { filenameFromUrl, validatePdfBuffer } = require("./paper-acquisition-file-utils.js");

async function downloadFirstPdfUrl({
  pdfUrls = [],
  originalUrl,
  sourceType,
  fetcher,
  maxBytes,
  timeoutMs,
  retryAttempts,
  retryDelayMs,
  maxRedirects,
  resolveHostname,
  storePdf,
  context,
  logger,
  curlDownload,
  preferCurlForArxiv
} = {}) {
  const candidates = Array.from(new Set((Array.isArray(pdfUrls) ? pdfUrls : [pdfUrls]).filter(Boolean)));
  let lastFailure = Result.fail("URL 页面未发现明确 PDF 链接");
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    emitFetchDebug({ logger, context, level: "info", status: "candidate", url: candidate, attempt: index + 1, attempts: candidates.length, timeoutMs });
    const result = preferCurlForArxiv && isExportArxivPdfUrl(candidate)
      ? await downloadPdfUrlWithCurl({ pdfUrl: candidate, originalUrl, sourceType, maxBytes, timeoutMs, storePdf, context, logger, curlDownload })
      : await downloadPdfUrl({ pdfUrl: candidate, originalUrl, sourceType, fetcher, maxBytes, timeoutMs, retryAttempts, retryDelayMs, maxRedirects, resolveHostname, storePdf, context, logger });
    if (result.ok) return result;
    lastFailure = result;
    emitFetchDebug({
      logger,
      context,
      level: "warn",
      status: index + 1 < candidates.length ? "candidate-failed" : "failed",
      url: candidate,
      attempt: index + 1,
      attempts: candidates.length,
      timeoutMs,
      error: result.error
    });
  }
  return lastFailure;
}

async function downloadPdfUrl({ pdfUrl, originalUrl, sourceType, fetcher, maxBytes, timeoutMs, retryAttempts, retryDelayMs, maxRedirects, resolveHostname, storePdf, context, logger } = {}) {
  const pdfFetched = await fetchWithLimits(pdfUrl, { fetcher, maxBytes, timeoutMs, retryAttempts, retryDelayMs, maxRedirects, resolveHostname, context, logger });
  if (!pdfFetched.ok) return pdfFetched;
  if (!isPdfResponse(pdfFetched)) return Result.fail("发现的论文链接不是 PDF");
  const validation = validatePdfBuffer(pdfFetched.buffer, { maxBytes });
  if (!validation.ok) return validation;
  const filename = filenameFromUrl(pdfFetched.url) || "paper.pdf";
  const stored = await storePdf({ buffer: pdfFetched.buffer, filename, sourceType, originalUrl });
  return Result.ok({
    sourceType,
    filename,
    mime: pdfFetched.mime || "application/pdf",
    size: pdfFetched.buffer.length,
    pdfRef: stored.pdfRef || stored.path || "",
    stagedPath: stored.stagedPath || stored.path || "",
    buffer: pdfFetched.buffer,
    originalUrl,
    resolvedUrl: pdfFetched.url
  });
}

async function downloadPdfUrlWithCurl({ pdfUrl, originalUrl, sourceType, maxBytes, timeoutMs, storePdf, context, logger, curlDownload } = {}) {
  emitFetchDebug({ logger, context, level: "info", status: "curl-attempt", url: pdfUrl, attempt: 1, attempts: 1, timeoutMs });
  const downloaded = await curlDownload(pdfUrl, { maxBytes, timeoutMs, context, logger });
  if (!downloaded.ok) {
    emitFetchDebug({ logger, context, level: "warn", status: "curl-failed", url: pdfUrl, attempt: 1, attempts: 1, timeoutMs, error: downloaded.error });
    return downloaded;
  }
  const response = { url: pdfUrl, mime: downloaded.mime || "application/pdf", buffer: downloaded.buffer };
  if (!isPdfResponse(response)) return Result.fail("发现的论文链接不是 PDF");
  const validation = validatePdfBuffer(response.buffer, { maxBytes });
  if (!validation.ok) return validation;
  const filename = filenameFromUrl(pdfUrl) || "paper.pdf";
  const stored = await storePdf({ buffer: response.buffer, filename, sourceType, originalUrl });
  emitFetchDebug({ logger, context, level: "info", status: "success", url: pdfUrl, attempt: 1, attempts: 1, timeoutMs, bytes: response.buffer.length });
  return Result.ok({
    sourceType,
    filename,
    mime: response.mime,
    size: response.buffer.length,
    pdfRef: stored.pdfRef || stored.path || "",
    stagedPath: stored.stagedPath || stored.path || "",
    buffer: response.buffer,
    originalUrl,
    resolvedUrl: pdfUrl
  });
}

async function fetchWithLimits(url, { fetcher, maxBytes = DEFAULT_MAX_BYTES, timeoutMs = 30000, retryAttempts = 1, retryDelayMs = 1000, maxRedirects = 5, resolveHostname, context = {}, logger = null } = {}) {
  const attempts = Math.max(1, Math.floor(Number(retryAttempts) || 1));
  let currentAttempt = 0;
  const run = withRetry(async () => {
    currentAttempt += 1;
    const startedAt = Date.now();
    emitFetchDebug({ logger, context, level: "info", status: "attempt", url, attempt: currentAttempt, attempts, timeoutMs });
    const result = await fetchWithLimitsOnce(url, { fetcher, maxBytes, timeoutMs, maxRedirects, resolveHostname, context, logger });
    const elapsedMs = Date.now() - startedAt;
    if (result.ok) {
      emitFetchDebug({ logger, context, level: "info", status: "success", url, attempt: currentAttempt, attempts, timeoutMs, elapsedMs, bytes: result.buffer?.length || 0 });
      return result;
    }
    const retryable = isRetryableFetchError(result.error);
    emitFetchDebug({ logger, context, level: retryable ? "warn" : "info", status: retryable ? "retryable-failure" : "failure", url, attempt: currentAttempt, attempts, timeoutMs, elapsedMs, error: result.error });
    if (retryable) {
      const error = new Error(result.error);
      error.result = result;
      throw error;
    }
    return result;
  }, {
    maxAttempts: retryAttempts,
    baseDelayMs: retryDelayMs,
    maxDelayMs: retryDelayMs,
    backoff: "fixed",
    onRetry: ({ nextAttempt, maxAttempts, delayMs, error }) => {
      emitFetchDebug({ logger, context, level: "warn", status: "retrying", url, attempt: nextAttempt, attempts: maxAttempts, timeoutMs, delayMs, error: error?.message || String(error || "") });
    }
  });
  try {
    return await run();
  } catch (error) {
    emitFetchDebug({ logger, context, level: "warn", status: "failed", url, attempt: currentAttempt, attempts, timeoutMs, error: error?.message || String(error || "") });
    return error.result || Result.fail(error.message || String(error));
  }
}

async function fetchWithLimitsOnce(url, { fetcher, maxBytes = DEFAULT_MAX_BYTES, timeoutMs = 30000, maxRedirects = 5, resolveHostname, context = {}, logger = null } = {}) {
  if (typeof fetcher !== "function") return Result.fail("URL 抓取服务不可用");
  let currentUrl = url;
  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
    const safe = await assertSafePublicUrl(currentUrl, { resolveHostname, timeoutMs });
    if (!safe.ok) return safe;
    const controller = new AbortController();
    let timedOut = false;
    let timer = null;
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    };
    resetTimer();
    try {
      const response = await fetcher(currentUrl, { redirect: "manual", signal: controller.signal, headers: { Accept: "application/pdf,text/html;q=0.9,*/*;q=0.2" } });
      resetTimer();
      const status = Number(response.status || 0);
      if (status >= 300 && status < 400 && response.headers?.get?.("location")) {
        currentUrl = new URL(response.headers.get("location"), currentUrl).toString();
        continue;
      }
      if (!response.ok) return Result.fail(`论文 URL 返回 HTTP ${status || "错误"}`);
      const contentLength = Number(response.headers?.get?.("content-length") || 0);
      if (contentLength > maxBytes) return Result.fail("PDF 文件过大");
      const body = await readResponseBuffer(response, { maxBytes, resetTimer, timeoutMs, url: currentUrl, context, logger });
      if (!body.ok) return body;
      const buffer = body.buffer;
      const mime = String(response.headers?.get?.("content-type") || "").split(";")[0].trim().toLowerCase();
      const text = isProbablyText(mime, buffer) ? buffer.toString("utf8") : "";
      return Result.ok({ url: currentUrl, status, mime, buffer, text });
    } catch (error) {
      return Result.fail(error?.name === "AbortError" || timedOut ? "论文 URL 抓取超时" : `论文 URL 抓取失败：${error.message || error}`);
    } finally {
      clearTimeout(timer);
    }
  }
  return Result.fail("论文 URL 重定向次数过多");
}

async function readResponseBuffer(response, { maxBytes = DEFAULT_MAX_BYTES, resetTimer = () => {}, timeoutMs = 30000, url = "", context = {}, logger = null } = {}) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const buffer = Buffer.from(await response.arrayBuffer());
    return buffer.length > maxBytes ? Result.fail("PDF 文件过大") : Result.ok({ buffer });
  }
  const startedAt = Date.now();
  const chunks = [];
  let bytes = 0;
  let lastProgressAt = startedAt;
  while (true) {
    resetTimer();
    const { done, value } = await reader.read();
    if (done) break;
    resetTimer();
    const chunk = Buffer.from(value);
    bytes += chunk.length;
    if (bytes > maxBytes) return Result.fail("PDF 文件过大");
    chunks.push(chunk);
    const now = Date.now();
    if (now - lastProgressAt >= 30000) {
      lastProgressAt = now;
      emitFetchDebug({ logger, context, level: "info", status: "download-progress", url, attempt: 1, attempts: 1, timeoutMs, elapsedMs: now - startedAt, bytes });
    }
  }
  return Result.ok({ buffer: Buffer.concat(chunks, bytes) });
}

async function defaultCurlDownload(url, { maxBytes = DEFAULT_MAX_BYTES, timeoutMs = 300000, context = {}, logger = null } = {}) {
  return new Promise((resolve) => {
    const args = ["--fail", "--silent", "--show-error", "--connect-timeout", "30", "--speed-time", String(Math.max(1, Math.ceil(Number(timeoutMs) / 1000))), "--speed-limit", "1", url];
    const child = spawn("curl", args, { stdio: ["ignore", "pipe", "pipe"] });
    const startedAt = Date.now();
    const chunks = [];
    const errors = [];
    let bytes = 0;
    let settled = false;
    let lastProgressAt = startedAt;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    child.stdout.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        child.kill("SIGTERM");
        finish(Result.fail("PDF 文件过大"));
        return;
      }
      chunks.push(chunk);
      const now = Date.now();
      if (now - lastProgressAt >= 30000) {
        lastProgressAt = now;
        emitFetchDebug({ logger, context, level: "info", status: "download-progress", url, attempt: 1, attempts: 1, timeoutMs, elapsedMs: now - startedAt, bytes });
      }
    });
    child.stderr.on("data", (chunk) => errors.push(Buffer.from(chunk).toString("utf8")));
    child.on("error", (error) => finish(Result.fail(`本地下载器启动失败：${error.message || error}`)));
    child.on("close", (code) => {
      if (settled) return;
      if (code !== 0) {
        finish(Result.fail(`本地下载器失败：${singleLine(errors.join(" ")) || `exit ${code}`}`));
        return;
      }
      finish(Result.ok({ buffer: Buffer.concat(chunks, bytes), mime: "application/pdf" }));
    });
  });
}

function emitFetchDebug({ logger = null, context = {}, level = "info", status = "", url = "", attempt = 1, attempts = 1, timeoutMs = 0, elapsedMs = 0, delayMs = 0, bytes = 0, error = "" } = {}) {
  const meta = { status, url, attempt, attempts, timeoutMs, elapsedMs, delayMs, bytes, error };
  logger?.[level]?.("paper PDF fetch", compactMeta(meta));
  context.reportProgress?.({
    stage: "fetching",
    stageIndex: 1,
    status,
    message: buildFetchProgressMessage(status, attempt, attempts),
    detail: buildFetchProgressDetail(meta)
  });
}

function buildFetchProgressMessage(status, attempt, attempts) {
  if (status === "candidate") return `正在尝试论文 PDF 下载源（第 ${attempt}/${attempts} 个）。`;
  if (status === "candidate-failed") return `当前论文 PDF 下载源失败，准备切换下载源（第 ${attempt}/${attempts} 个）。`;
  if (status === "curl-attempt") return "正在用本地下载器获取论文 PDF。";
  if (status === "curl-failed") return "本地下载器获取论文 PDF 失败。";
  if (status === "download-progress") return "论文 PDF 正在下载。";
  if (status === "attempt") return `正在下载论文 PDF（第 ${attempt}/${attempts} 次）。`;
  if (status === "retrying") return `论文 PDF 下载失败，准备重试（第 ${attempt}/${attempts} 次）。`;
  if (status === "success") return "论文 PDF 下载完成，正在归档。";
  if (status === "failed") return "论文 PDF 下载失败。";
  return "论文 PDF 下载状态更新。";
}

function buildFetchProgressDetail(meta = {}) {
  return [meta.url, meta.timeoutMs ? `timeout=${meta.timeoutMs}ms` : "", meta.elapsedMs ? `elapsed=${meta.elapsedMs}ms` : "", meta.delayMs ? `retryDelay=${meta.delayMs}ms` : "", meta.bytes ? `bytes=${meta.bytes}` : "", meta.error ? `error=${meta.error}` : ""].filter(Boolean).join(" | ");
}

function compactMeta(meta = {}) {
  return Object.fromEntries(Object.entries(meta).filter(([, value]) => value !== "" && value !== 0 && value !== null && value !== undefined));
}

function isExportArxivPdfUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.hostname.toLowerCase() === "export.arxiv.org" && /^\/pdf\//i.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isRetryableFetchError(error = "") {
  return /超时|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|socket hang up|network/i.test(String(error || ""));
}

function isPdfResponse(response = {}) {
  return response.mime === "application/pdf" || response.buffer?.subarray?.(0, 5)?.toString("latin1") === "%PDF-";
}

function isHtmlResponse(response = {}) {
  return /html/i.test(response.mime || "") || /^\s*<!doctype html/i.test(response.text || "") || /<html[\s>]/i.test(response.text || "");
}

function isProbablyText(mime, buffer) {
  return /^text\//i.test(mime || "") || /html|xml|json/i.test(mime || "") || !buffer.subarray(0, 32).includes(0);
}

module.exports = {
  downloadFirstPdfUrl,
  fetchWithLimits,
  defaultCurlDownload,
  isPdfResponse,
  isHtmlResponse
};
