"use strict";

const crypto = require("node:crypto");
const { mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createDoclingLoader } = require("../document-loaders/docling-loader.js");
const {
  extractPdfTextWithPdfParse,
  extractPdfTextWithPdfium
} = require("../ingest/material/pdf-text-extraction-service.js");
const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { createProspectusOcrCheckpointStore } = require("./prospectus-ocr-checkpoint-store.js");
const {
  inspectProspectusPageText,
  buildProspectusOcrBatches,
  planProspectusDoclingRouting
} = require("./prospectus-page-quality-service.js");

const PIPELINE_VERSION = 2;

function createProspectusPdfExtractionService({
  readRuntimeEnv,
  pdfTextExtractor = extractPdfTextWithPdfParse,
  pdfiumTextExtractor = extractPdfTextWithPdfium,
  doclingLoader = createDoclingLoader(),
  checkpointStore = createProspectusOcrCheckpointStore(),
  batchSize = 12,
  concurrency = 2,
  maxTablePages = 0,
  batchTimeoutMs = 8 * 60 * 1000,
  retryPolicy = { maxAttempts: 2, baseDelayMs: 1000, backoff: "fixed" }
} = {}) {
  async function extractPdf(input = {}, context = {}) {
    const resolved = await resolvePdfInput(input);
    if (!resolved.ok) return resolved;
    try {
      const textLayers = await Promise.all([
        pdfTextExtractor(resolved.buffer, { preservePages: true }),
        pdfiumTextExtractor(resolved.inputPath, { readRuntimeEnv })
      ]);
      const explicitlyExpectsChinese = typeof input.expectsChinese === "boolean"
        ? input.expectsChinese
        : null;
      const textLayer = selectBestTextLayerPages(textLayers, {
        expectsChinese: explicitlyExpectsChinese === true
      });
      if (!textLayer.ok) {
        return Result.fail(`招股书文本层分页失败：${textLayers.map((item) => item?.error || item?.engine || "不可用").join("；")}`);
      }
      const pages = normalizeTextLayerPages(textLayer.pages, textLayer.pageCount);
      const languageCoverage = inspectDocumentLanguageCoverage(pages);
      const expectsChinese = resolveProspectusLanguageExpectation(
        explicitlyExpectsChinese,
        languageCoverage
      );
      const documentChineseReadable = languageCoverage.cjkRatio >= 0.05;
      const pageQuality = pages.map((page) => inspectProspectusPageText(page, {
        expectsChinese,
        documentChineseReadable
      }));
      const documentKey = createDocumentKey(resolved.buffer);
      const reusable = await readReusableCheckpoint(checkpointStore, documentKey, pages.length);
      const routing = planProspectusDoclingRouting(pageQuality, { maxTablePages });
      const targetPages = routing.targetPages;
      const targetPageSet = new Set(targetPages);
      const completed = new Map(Object.entries(reusable.pages || {})
        .map(([page, value]) => [Number(page), value])
        .filter(([page]) => targetPageSet.has(page)));
      const reusedPageCount = completed.size;
      const pendingPages = targetPages.filter((page) => !completed.has(page));
      const batches = buildProspectusOcrBatches(pendingPages, batchSize);
      reportOcrPlan(context, { pages, targetPages, skippedTrailingPages: routing.skippedTrailingPages, completed, batches });
      if (batches.length) {
        const checkpoint = {
          version: PIPELINE_VERSION,
          documentKey,
          pageCount: pages.length,
          pages: Object.fromEntries(completed),
          updatedAt: new Date().toISOString()
        };
        await runBatches({
          batches,
          inputPath: resolved.inputPath,
          doclingLoader,
          checkpointStore,
          checkpoint,
          completed,
          targetPageCount: targetPages.length,
          batchTimeoutMs,
          concurrency,
          retryPolicy,
          context
        });
      }
      const mergedPages = mergePageText(pages, completed);
      const markdown = mergedPages.map((page) => `## Page ${page.page}\n\n${page.text}`).join("\n\n");
      return Result.ok({
        filename: input.filename || path.basename(resolved.inputPath),
        engine: targetPages.length ? `${textLayer.engine}+docling-selective` : textLayer.engine,
        markdown,
        text: markdown,
        pages: mergedPages,
        pageCount: pages.length,
        fallbackTextEngine: textLayer.engine || "",
        language: {
          detected: detectProspectusTextLanguage(languageCoverage),
          expectsChinese,
          source: explicitlyExpectsChinese === null ? "text-layer" : "explicit",
          cjkRatio: languageCoverage.cjkRatio,
          latinRatio: languageCoverage.latinRatio
        },
        ocr: {
          documentKey,
          checkpointRef: checkpointStore.getCheckpointRef?.(documentKey) || "",
          targetPages: targetPages.length,
          skippedTrailingPages: routing.skippedTrailingPages,
          reusedPages: reusedPageCount,
          batchSize,
          batchCount: batches.length,
          concurrency: Math.max(1, Number(concurrency) || 1),
          layoutSensitivePages: pageQuality.filter((quality) => quality.layoutSensitive).length,
          tableCandidatePages: pageQuality.filter((quality) => quality.tableCandidate).length,
          documentCjkRatio: languageCoverage.cjkRatio,
          textEngines: textLayer.engines
        }
      });
    } catch (error) {
      return Result.fail(`招股书分批 OCR 失败：${error.message || String(error)}`);
    } finally {
      await resolved.cleanup?.();
    }
  }

  return { extractPdf };
}

async function runBatches({
  batches,
  inputPath,
  doclingLoader,
  checkpointStore,
  checkpoint,
  completed,
  targetPageCount,
  batchTimeoutMs,
  concurrency,
  retryPolicy,
  context
}) {
  let nextBatch = 0;
  let persisted = Promise.resolve();
  const runBatchWithRetry = withRetry(async (batch) => {
    const result = await doclingLoader.load(inputPath, {
      timeoutMs: batchTimeoutMs,
      generatePictureImages: false,
      forceFullPageOcr: true,
      pageRange: [batch.startPage, batch.endPage]
    });
    if (!result?.ok) throw new Error(result?.error || `Page ${batch.startPage}-${batch.endPage} OCR 失败`);
    return result;
  }, { ...retryPolicy, signal: context.signal || null });

  async function worker() {
    while (nextBatch < batches.length) {
      const batch = batches[nextBatch];
      nextBatch += 1;
      const result = await runBatchWithRetry(batch);
      const extracted = new Map((result.pages || []).map((page) => [Number(page.page), String(page.text || "").trim()]));
      for (const page of batch.pageNumbers) {
        completed.set(page, {
          text: extracted.get(page) || "",
          engine: "docling",
          completedAt: new Date().toISOString()
        });
      }
      checkpoint.pages = Object.fromEntries(completed);
      checkpoint.updatedAt = new Date().toISOString();
      persisted = persisted.then(() => checkpointStore.writeCheckpoint(checkpoint.documentKey, checkpoint));
      await persisted;
      reportBatchProgress(context, { batch, batches, completed, targetPageCount });
    }
  }

  const workerCount = Math.min(batches.length, Math.max(1, Math.floor(Number(concurrency) || 1)));
  await Promise.all(Array.from({ length: workerCount }, worker));
  await persisted;
}

async function resolvePdfInput(input = {}) {
  let buffer = Buffer.isBuffer(input.buffer) ? input.buffer : Buffer.from(String(input.dataBase64 || ""), "base64");
  if (!buffer.length && input.stagedPath) {
    try {
      buffer = await readFile(input.stagedPath);
    } catch (error) {
      return Result.fail(`无法读取招股书 PDF：${error.message}`);
    }
  }
  if (!buffer.length) return Result.fail("招股书 PDF 内容为空");
  if (input.stagedPath) return Result.ok({ buffer, inputPath: input.stagedPath, cleanup: null });
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-prospectus-"));
  const inputPath = path.join(tempDir, path.basename(input.filename || "prospectus.pdf"));
  await writeFile(inputPath, buffer);
  return Result.ok({ buffer, inputPath, cleanup: () => rm(tempDir, { recursive: true, force: true }) });
}

function normalizeTextLayerPages(pages = [], reportedPageCount = 0) {
  const byPage = new Map(pages.map((page, index) => [Number(page.page || index + 1), String(page.text || "").trim()]));
  const pageCount = Math.max(Number(reportedPageCount || 0), ...byPage.keys());
  return Array.from({ length: pageCount }, (_, index) => ({ page: index + 1, text: byPage.get(index + 1) || "" }));
}

function mergePageText(textLayerPages, completed) {
  return textLayerPages.map((page) => {
    const ocr = completed.get(page.page);
    const ocrText = String(ocr?.text || "").trim();
    return {
      page: page.page,
      text: ocrText || page.text,
      synthetic: false,
      extractionEngine: ocrText ? "docling" : (page.extractionEngine || "text-layer")
    };
  });
}

function selectBestTextLayerPages(results = [], { expectsChinese = true } = {}) {
  const available = results.filter((result) => result?.ok && Array.isArray(result.pages) && result.pages.length);
  if (!available.length) return Result.fail("没有可用文本层");
  const pageCount = Math.max(...available.map((result) => Number(result.pageCount || result.pages.length || 0)));
  const indexed = available.map((result) => ({
    engine: result.engine || "text-layer",
    pages: new Map(result.pages.map((page, index) => [Number(page.page || index + 1), String(page.text || "").trim()]))
  }));
  const pages = Array.from({ length: pageCount }, (_, index) => {
    const page = index + 1;
    const candidates = indexed.map((source) => ({ engine: source.engine, text: source.pages.get(page) || "" }));
    const selected = candidates.sort((left, right) => scoreTextLayerPage(right.text, expectsChinese) - scoreTextLayerPage(left.text, expectsChinese))[0];
    return { page, text: selected?.text || "", extractionEngine: selected?.engine || "" };
  });
  const engines = Array.from(new Set(pages.map((page) => page.extractionEngine).filter(Boolean)));
  return Result.ok({ pages, pageCount, engine: engines.join("+") || available[0].engine || "text-layer", engines });
}

function scoreTextLayerPage(value = "", expectsChinese = true) {
  const meaningful = String(value || "").replace(/\s+/g, "");
  const cjk = (meaningful.match(/[\u3400-\u9fff]/g) || []).length;
  const replacement = (meaningful.match(/[\uFFFD□■]/g) || []).length;
  return meaningful.length + (expectsChinese ? cjk * 3 : 0) - replacement * 20;
}

function inspectDocumentLanguageCoverage(pages = []) {
  const meaningful = pages.map((page) => String(page.text || "")).join("").replace(/\s+/g, "");
  const cjkCount = (meaningful.match(/[\u3400-\u9fff]/g) || []).length;
  const latinCount = (meaningful.match(/[A-Za-z]/g) || []).length;
  return {
    textChars: meaningful.length,
    cjkCount,
    cjkRatio: meaningful.length ? cjkCount / meaningful.length : 0,
    latinCount,
    latinRatio: meaningful.length ? latinCount / meaningful.length : 0
  };
}

function resolveProspectusLanguageExpectation(explicitValue, coverage = {}) {
  if (typeof explicitValue === "boolean") return explicitValue;
  if (Number(coverage.cjkRatio || 0) >= 0.05) return true;
  if (Number(coverage.latinRatio || 0) >= 0.2 && Number(coverage.textChars || 0) >= 1000) return false;
  return true;
}

function detectProspectusTextLanguage(coverage = {}) {
  if (Number(coverage.cjkRatio || 0) >= 0.05) return "zh";
  if (Number(coverage.latinRatio || 0) >= 0.2) return "en";
  return "unknown";
}

async function readReusableCheckpoint(checkpointStore, documentKey, pageCount) {
  const checkpoint = await checkpointStore.readCheckpoint(documentKey);
  if (checkpoint?.version !== PIPELINE_VERSION || checkpoint?.documentKey !== documentKey || Number(checkpoint?.pageCount) !== pageCount) {
    return { pages: {} };
  }
  return checkpoint;
}

function createDocumentKey(buffer) {
  return `prospectus_${crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 24)}_v${PIPELINE_VERSION}`;
}

function reportOcrPlan(context, { pages, targetPages, skippedTrailingPages = [], completed, batches }) {
  context.reportProgress?.({
    stage: "prospectus-ocr",
    stageIndex: 2,
    message: targetPages.length ? "已完成逐页质量判定，开始分批 OCR。" : "PDF 文本层可直接使用。",
    detail: `${pages.length} 页；跳过无实质内容尾页 ${skippedTrailingPages.length} 页；需 Docling ${targetPages.length} 页；复用检查点 ${completed.size} 页；待处理 ${batches.length} 批。`,
    monitor: {
      kind: "prospectus",
      activity: "ocr_routing",
      totalPageCount: pages.length,
      skippedTrailingPageCount: skippedTrailingPages.length,
      skippedTrailingPages,
      skippedPageRanges: skippedTrailingPages.join(","),
      targetPageCount: targetPages.length,
      pendingBatchCount: batches.length
    }
  });
}

function reportBatchProgress(context, { batch, batches, completed, targetPageCount }) {
  context.reportProgress?.({
    stage: "prospectus-ocr",
    stageIndex: 2,
    message: `招股书 OCR 已完成 ${Math.min(completed.size, targetPageCount)}/${targetPageCount} 页。`,
    detail: `完成 Page ${batch.startPage}-${batch.endPage}；本次共 ${batches.length} 批，结果已写入检查点。`
  });
}

module.exports = {
  PIPELINE_VERSION,
  createProspectusPdfExtractionService,
  createDocumentKey,
  detectProspectusTextLanguage,
  inspectDocumentLanguageCoverage,
  normalizeTextLayerPages,
  mergePageText,
  resolveProspectusLanguageExpectation,
  selectBestTextLayerPages,
  inspectDocumentChineseCoverage: inspectDocumentLanguageCoverage
};
