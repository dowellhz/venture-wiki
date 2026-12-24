"use strict";

const { copyFile, mkdtemp, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { PDFParse } = require("pdf-parse");
const { createPdfOcrWorkerFactory } = require("./pdf-ocr-worker-process.js");
const defaultCreateOcrWorker = createPdfOcrWorkerFactory();
const chiSimData = require("@tesseract.js-data/chi_sim");
const engData = require("@tesseract.js-data/eng");
const { Result } = require("../../shared/result.js");
const { createPdfParseLoadParameters } = require("./pdf-text-extraction-service.js");
const { runCancellablePdfOperation, oncePdfCleanup } = require("./pdf-extraction-cancellation.js");
const { createPdfOcrPageCheckpoint } = require("./pdf-ocr-page-checkpoint.js");
const { createDerivedArtifactDescriptor } = require("../../shared/derived-artifact-model.js");
const defaultRecognitionVersion = [require("tesseract.js/package.json").version,
  require("tesseract.js-core/package.json").version, require("@tesseract.js-data/chi_sim/package.json").version,
  require("@tesseract.js-data/eng/package.json").version, require("pdfjs-dist/package.json").version].join(":");
const { meaningfulText } = require("./pdf-text-quality-service.js");

function createPdfOcrExtractionService({
  createParser = defaultCreateParser,
  createOcrWorker = defaultCreateOcrWorker,
  languageDirectoryFactory = createLanguageDirectory,
  renderBatchSize = 4,
  renderScale = 2,
  maxPages = 80,
  recognitionVersion = defaultRecognitionVersion
} = {}) {
  const revision = createDerivedArtifactDescriptor({ artifactType: "pdf-ocr-engine", transformKey: "tesseract-chi-sim-eng-oem1",
    transformVersion: "pdf-ocr-normalize-v1", dependencies: { recognitionVersion, renderScale, maxPages } }).revision;
  async function extractPdf({ buffer, filename = "document.pdf", targetPages = [] } = {}, context = {}) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) return Result.fail("PDF OCR 输入为空");
    const pages = [];
    let parser = null;
    let worker = null;
    let languageDirectory = null;
    const stopWorker = oncePdfCleanup(() => worker?.terminate?.());
    const stopParser = oncePdfCleanup(() => parser?.destroy?.());
    const signal = context.signal;
    try {
      throwIfAborted(signal);
      parser = createParser(buffer);
      const info = await runCancellablePdfOperation(() => parser.getInfo(), {
        signal, cancel: stopParser, cleanupLate: () => parser.destroy?.()
      });
      const pageCount = Number(info?.total || 0);
      if (!pageCount) return Result.fail("PDF OCR 无法读取页数");
      if (pageCount > maxPages) return Result.fail(`PDF OCR 页数超过限制：${pageCount}/${maxPages}`);
      const normalizedTargets = normalizeTargetPages(targetPages, pageCount);
      const pageCheckpoint = createPdfOcrPageCheckpoint({ buffer, revision, targetPages: normalizedTargets, context });
      const pending = [];
      for (const page of normalizedTargets) {
        let restored;
        try { restored = await pageCheckpoint?.(page).restore(); }
        catch (error) { throw Object.assign(error, { code: "PDF_OCR_RESTORE_UNCONFIRMED" }); }
        if (restored) pages.push(restored);
        else pending.push(page);
      }
      if (pending.length) {
        throwIfAborted(context.signal);
        languageDirectory = await languageDirectoryFactory({ signal });
        throwIfAborted(signal);
        worker = await createOcrWorker(languageDirectory.path, { signal });
        throwIfAborted(signal);
      }
      for (const batch of chunk(pending, renderBatchSize)) {
        throwIfAborted(context.signal);
        const screenshots = await runCancellablePdfOperation(() => parser.getScreenshot({
          partial: batch,
          scale: renderScale,
          imageBuffer: true,
          imageDataUrl: false
        }), { signal, cancel: stopParser });
        for (const screenshot of screenshots.pages || []) {
          throwIfAborted(context.signal);
          const page = Number(screenshot.pageNumber || 0);
          if (!batch.includes(page) || pages.some(result => result.page === page)) throw new Error("PDF OCR 渲染页号不匹配");
          const recognized = await runCancellablePdfOperation(() => worker.recognize(Buffer.from(screenshot.data || [])), { signal, cancel: stopWorker });
          const result = { page, text: normalizeOcrText(recognized?.data?.text) };
          pages.push(result);
          try { await pageCheckpoint?.(page).save(result); }
          catch (error) { throw Object.assign(error, { code: "PDF_OCR_CHECKPOINT_UNCONFIRMED" }); }
          context.onProgress?.({
            stage: "pdf-ocr",
            status: "running",
            message: `图片型 PDF OCR 已完成 ${pages.length}/${normalizedTargets.length} 页。`,
            detail: `Page ${page}; engine=tesseract.js`
          });
        }
      }
      if (pages.length !== normalizedTargets.length || new Set(pages.map(page => page.page)).size !== pages.length
        || pages.some(page => !normalizedTargets.includes(page.page))) throw new Error("PDF OCR 页面结果不完整");
      const recognizedPages = pages.sort((left, right) => left.page - right.page);
      const markdown = recognizedPages
        .map((page) => `## Page ${page.page}\n\n${page.text}`)
        .join("\n\n");
      if (meaningfulText(recognizedPages.map((page) => page.text).join("")).length < 120) {
        return Result.fail("图片型 PDF OCR 未抽取到足够文本");
      }
      return Result.ok({
        filename,
        engine: "tesseract.js",
        markdown,
        text: markdown,
        pages: recognizedPages,
        pageCount,
        targetPages: normalizedTargets
      });
    } catch (error) {
      if (context.signal?.aborted) {
        error.partialExtraction = partialExtraction(pages);
        throw error;
      }
      return Result.fail(`图片型 PDF OCR 失败：${error.message || String(error)}`, {
        code: error.code || "PDF_OCR_FAILED", retryable: true,
        partialExtraction: partialExtraction(pages)
      });
    } finally {
      await stopWorker().catch(() => {});
      await stopParser().catch(() => {});
      await languageDirectory?.cleanup?.().catch(() => {});
    }
  }

  return { extractPdf, getRevision: () => revision };
}

function partialExtraction(pages) {
  const retained = [...pages].sort((a, b) => a.page - b.page);
  return { engine: "tesseract.js", complete: false, pages: retained,
    text: retained.map(page => `## Page ${page.page}\n\n${page.text}`).join("\n\n") };
}

function defaultCreateParser(buffer) {
  return new PDFParse(createPdfParseLoadParameters(buffer));
}

async function createLanguageDirectory({ signal, makeDirectory = mkdtemp, copy = copyLanguageData, remove = rm } = {}) {
  throwIfAborted(signal);
  const directory = await makeDirectory(path.join(os.tmpdir(), "enterprise-wiki-tesseract-"));
  const cleanup = oncePdfCleanup(() => remove(directory, { recursive: true, force: true }));
  try {
    throwIfAborted(signal);
    const results = await Promise.allSettled([copy(chiSimData, directory), copy(engData, directory)]);
    throwIfAborted(signal);
    const failed = results.find(result => result.status === "rejected");
    if (failed) throw failed.reason;
    return { path: directory, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

async function copyLanguageData(language, directory) {
  const filename = `${language.code}.traineddata.gz`;
  await copyFile(path.join(language.langPath, filename), path.join(directory, filename));
}

function normalizeTargetPages(targetPages, pageCount) {
  const normalized = Array.from(new Set((Array.isArray(targetPages) ? targetPages : [])
    .map(Number)
    .filter((page) => Number.isInteger(page) && page >= 1 && page <= pageCount)))
    .sort((left, right) => left - right);
  return normalized.length
    ? normalized
    : Array.from({ length: pageCount }, (_, index) => index + 1);
}

function normalizeOcrText(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    .replace(/(?<=[\u3400-\u9fff])[ \t]+(?=[\u3400-\u9fff])/g, "")
    .replace(/[ \t]+([,.;:!?，。；：！？、])/g, "$1")
    .replace(/([（【《])\s+/g, "$1")
    .replace(/\s+([）】》])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

function chunk(values, size) {
  const normalizedSize = Math.max(1, Number(size) || 1);
  const batches = [];
  for (let index = 0; index < values.length; index += normalizedSize) {
    batches.push(values.slice(index, index + normalizedSize));
  }
  return batches;
}

function throwIfAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error("PDF OCR 已取消");
  error.name = "AbortError";
  throw error;
}

module.exports = {
  createLanguageDirectory,
  createPdfOcrExtractionService,
  normalizeOcrText,
  normalizeTargetPages
};
