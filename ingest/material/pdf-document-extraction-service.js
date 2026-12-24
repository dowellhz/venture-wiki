"use strict";

const path = require("node:path");
const { extractMarkdownFigures } = require("../../shared/figure-extraction-service.js");
const { extractPdfTextWithPdfium } = require("./pdf-text-extraction-service.js");
const { throwIfAborted } = require("../../storage/jobs/job-abort.js");
const { meaningfulText } = require("./pdf-text-quality-service.js");

async function extractPdfDocument({
  readRuntimeEnv,
  filename,
  inputPath,
  buffer,
  stagedPath,
  tempDir,
  doclingLoader,
  pythonPath,
  pdfTextExtractor,
  pdfiumTextExtractor = extractPdfTextWithPdfium,
  pdfOcrExtractor,
  pdfTextQualityInspector,
  buildSuccess,
  collectExtractedAssets,
  preservePdfPages = false,
  preferDoclingText = false,
  doclingTimeoutMs,
  extractPdfFigures = true,
  forceFullPageOcr = false,
  signal,
  onProgress,
  extractionContext = {}
}) {
  const assetsDir = path.join(tempDir, "assets");
  throwIfAborted(signal);
  const results = await Promise.allSettled([
    pdfTextExtractor(buffer, { preservePages: preservePdfPages, signal }),
    doclingLoader.load(inputPath, {
      assetsDir,
      signal,
      timeoutMs: doclingTimeoutMs,
      generatePictureImages: extractPdfFigures,
      forceFullPageOcr
    })
  ]);
  throwIfAborted(signal);
  const failure = results.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
  const [nodeTextLayer, docling] = results.map(result => result.value);
  const figures = docling.ok
    ? mergeDoclingFigureMetadata(
      extractMarkdownFigures(docling.markdown, { allowRelative: true }),
      docling.figures
    )
    : [];
  const assets = docling.ok
    ? attachFigureMetadata(await collectExtractedAssets(assetsDir, { signal }), figures)
    : [];
  const nodeTextQuality = nodeTextLayer.ok
    ? pdfTextQualityInspector(nodeTextLayer)
    : { ok: false, requiresOcr: true, reason: nodeTextLayer.error || "Node 文本层不可用" };
  const doclingHasUsefulText = docling.ok && (
    meaningfulText(docling.markdown).length >= 120
    || !nodeTextLayer.ok
  );
  if (
    preferDoclingText
    && docling.ok
    && extractionTextScore(docling.markdown) > extractionTextScore(nodeTextLayer.markdown) * 1.15
  ) {
    const doclingText = preservePdfPages && Array.isArray(docling.pages) && docling.pages.length
      ? docling.pages
        .map((page) => `## Page ${Number(page.page)}\n\n${String(page.text || "").trim()}`)
        .join("\n\n")
      : docling.markdown;
    return buildSuccess(filename, doclingText, docling.engine, assets, stagedPath, {
      figures,
      preserveMarkdown: true,
      pageCount: nodeTextLayer.pageCount || null,
      fallbackTextEngine: nodeTextLayer.engine || "",
      provenancePages: Array.isArray(docling.pages) ? docling.pages.length : 0
    });
  }
  if (!forceFullPageOcr && nodeTextLayer.ok && nodeTextQuality.ok) {
    return buildSuccess(
      filename,
      mergeFigureMarkdown(nodeTextLayer.markdown, figures),
      figures.length ? `${nodeTextLayer.engine}+docling-figures` : nodeTextLayer.engine,
      assets,
      stagedPath,
      { figures, pageCount: nodeTextLayer.pageCount || null }
    );
  }
  if (doclingHasUsefulText) {
    return buildSuccess(filename, docling.markdown, docling.engine, assets, stagedPath, {
      figures,
      preserveMarkdown: true,
      pageCount: nodeTextLayer.pageCount || docling.pages?.length || null,
      fallbackTextEngine: nodeTextLayer.engine || "",
      provenancePages: Array.isArray(docling.pages) ? docling.pages.length : 0
    });
  }
  throwIfAborted(signal);
  const ocr = await pdfOcrExtractor.extractPdf({
    buffer,
    filename,
    targetPages: forceFullPageOcr ? [] : nodeTextQuality.targetPages
  }, { ...extractionContext, signal, onProgress });
  throwIfAborted(signal);
  if (ocr.ok) {
    const engine = nodeTextLayer.engine
      ? `${nodeTextLayer.engine}+${ocr.engine}`
      : ocr.engine;
    const pages = mergePdfTextPages(
      nodeTextLayer.pages,
      ocr.pages,
      ocr.pageCount || nodeTextLayer.pageCount
    );
    const markdown = pages
      .map((page) => `## Page ${page.page}\n\n${page.text}`)
      .join("\n\n");
    return buildSuccess(filename, markdown, engine, assets, stagedPath, {
      figures,
      preserveMarkdown: true,
      pageCount: ocr.pageCount || nodeTextLayer.pageCount || null,
      fallbackTextEngine: nodeTextLayer.engine || ""
    });
  }

  if (ocr.code === "PDF_OCR_RESTORE_UNCONFIRMED" || ocr.code === "PDF_OCR_CHECKPOINT_UNCONFIRMED"
    || ocr.partialExtraction?.pages?.length) return ocr;

  const textLayer = await pdfiumTextExtractor(inputPath, { pythonPath, signal, readRuntimeEnv });
  throwIfAborted(signal);
  if (textLayer.ok) {
    return buildSuccess(
      filename,
      mergeFigureMarkdown(textLayer.markdown, figures),
      figures.length ? `${textLayer.engine}+docling-figures` : textLayer.engine,
      assets,
      stagedPath,
      { figures }
    );
  }
  if (docling.ok) {
    return buildSuccess(filename, docling.markdown, docling.engine, assets, stagedPath, { figures });
  }
  throw new Error([
    `PDF 解析失败：Node 文本层 ${nodeTextQuality.reason || nodeTextLayer.error || "不可用"}`,
    `OCR ${ocr.error || "不可用"}`,
    `Python 文本层 ${textLayer.error || "不可用"}`,
    `Docling ${docling.error || "不可用"}`
  ].join("；"));
}

function mergePdfTextPages(textPages, ocrPages, reportedPageCount = 0) {
  const textByPage = pageTextMap(textPages);
  const ocrByPage = pageTextMap(ocrPages);
  const pageCount = Math.max(
    Number(reportedPageCount || 0),
    ...textByPage.keys(),
    ...ocrByPage.keys(),
    0
  );
  return Array.from({ length: pageCount }, (_, index) => {
    const page = index + 1;
    return {
      page,
      text: ocrByPage.get(page) || textByPage.get(page) || ""
    };
  });
}

function pageTextMap(pages) {
  return new Map((Array.isArray(pages) ? pages : []).map((page, index) => [
    Number(page?.page || page?.pageNumber || index + 1),
    String(page?.text || "").trim()
  ]));
}

function extractionTextScore(value = "") {
  const text = String(value || "");
  const meaningful = text.replace(/\s+/g, "");
  if (!meaningful) return 0;
  const cjk = (meaningful.match(/[\u3400-\u9fff]/g) || []).length;
  const letters = (meaningful.match(/[A-Za-z]/g) || []).length;
  return Math.min(meaningful.length, 250000) + cjk * 3 + letters * 0.25;
}

function attachFigureMetadata(assets, figures) {
  return assets.map((asset) => {
    const figure = figures.find((item) => (
      item.url === asset.path
      || item.url.endsWith(`/${asset.filename}`)
    ));
    return figure
      ? { ...asset, caption: figure.caption, page: figure.page, figureId: figure.id }
      : asset;
  });
}

function mergeDoclingFigureMetadata(figures, metadata) {
  const rows = Array.isArray(metadata) ? metadata : [];
  return figures.map((figure, index) => {
    const filename = path.basename(String(figure.url || ""));
    const row = rows.find((item) => (
      filename && path.basename(String(item?.uri || "")) === filename
    ))
      || rows.find((item) => (
        item?.selfRef
        && String(figure.url || "").includes(String(item.selfRef).replace(/^#\/?/, ""))
      ))
      || rows[index];
    return {
      ...figure,
      caption: figure.caption || String(row?.caption || "").trim(),
      page: Number(row?.page || figure.page || 0) || null,
      doclingRef: String(row?.selfRef || "")
    };
  });
}

function mergeFigureMarkdown(markdown, figures) {
  if (!figures.length) return markdown;
  const missing = figures.filter((figure) => !String(markdown || "").includes(`](${figure.url})`));
  if (!missing.length) return markdown;
  return [
    String(markdown || "").trim(),
    "## 论文图表",
    missing.map((figure) => `![${figure.caption || figure.id}](${figure.url})`).join("\n\n")
  ].join("\n\n");
}

module.exports = {
  extractPdfDocument,
  mergePdfTextPages
};
