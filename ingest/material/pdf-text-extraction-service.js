"use strict";

const path = require("node:path");
const { PDFParse } = require("pdf-parse");
const { Result } = require("../../shared/result.js");
const { meaningfulText } = require("./pdf-text-quality-service.js");

const { executeChildProcess } = require("../../shared/child-process-executor.js");
const { throwIfAborted } = require("../../storage/jobs/job-abort.js");
const { runCancellablePdfOperation, oncePdfCleanup } = require("./pdf-extraction-cancellation.js");

async function extractPdfTextWithPdfParse(buffer, { preservePages = false, signal, createParser = defaultCreateParser } = {}) {
  let parser = null;
  const cleanup = oncePdfCleanup(() => parser?.destroy?.());
  try {
    throwIfAborted(signal);
    parser = createParser(buffer);
    const result = await runCancellablePdfOperation(() => parser.getText({ pageJoiner: "\n\n" }), {
      signal, cancel: cleanup, cleanupLate: () => parser.destroy?.()
    });
    const pages = (Array.isArray(result?.pages) ? result.pages : []).map((page, index) => ({
      page: Number(page?.num || page?.pageNumber || index + 1),
      text: String(page?.text || "").trim()
    }));
    const markdown = preservePages && pages.length
      ? pages.map((page) => `## Page ${page.page}\n\n${page.text}`).join("\n\n")
      : String(result?.text || "").trim();
    const textChars = meaningfulText(pages.map((page) => page.text).join("")).length;
    if (textChars < 80) return Result.fail("PDF 文本层内容过少");
    return { ok: true, engine: "pdf-parse", markdown, pages, pageCount: Number(result?.total || pages.length || 0) || null };
  } catch (error) {
    if (signal?.aborted || error.name === "AbortError") throw error;
    return Result.fail(error.message || String(error));
  } finally {
    await cleanup().catch(() => {});
  }
}

function defaultCreateParser(buffer) { return new PDFParse(createPdfParseLoadParameters(buffer)); }

function createPdfParseLoadParameters(buffer, {
  resolveAssetDirectory = resolvePdfJsAssetDirectory
} = {}) {
  return {
    data: buffer,
    cMapUrl: resolveAssetDirectory("cmaps"),
    cMapPacked: true,
    standardFontDataUrl: resolveAssetDirectory("standard_fonts"),
    useSystemFonts: true
  };
}

function resolvePdfJsAssetDirectory(directory) {
  const packageRoot = path.dirname(require.resolve("pdfjs-dist/package.json"));
  return `${path.join(packageRoot, directory)}${path.sep}`;
}

async function extractPdfTextWithPdfium(inputPath, {
  readRuntimeEnv = () => undefined,
  pythonPath = readRuntimeEnv("PYTHON_BIN") || readRuntimeEnv("PYTHON") || "python3",
  timeoutMs = Number(readRuntimeEnv("PDF_TEXT_TIMEOUT_MS") || 60000),
  signal, executeFile = executeChildProcess
} = {}) {
  try {
    throwIfAborted(signal);
    const { stdout } = await executeFile(pythonPath, [
      "-c",
      [
        "import json",
        "import sys",
        "import pypdfium2 as pdfium",
        "pdf = pdfium.PdfDocument(sys.argv[1])",
        "pages = []",
        "for index in range(len(pdf)):",
        "    page = pdf[index]",
        "    text = page.get_textpage().get_text_range() or ''",
        "    pages.append({'page': index + 1, 'text': text.strip()})",
        "print(json.dumps({'pages': pages, 'pageCount': len(pdf)}, ensure_ascii=False))"
      ].join("\n"),
      inputPath
    ], { signal, killSignal: "SIGKILL", timeout: Math.max(1000, Number(timeoutMs) || 60000), maxBuffer: 80 * 1024 * 1024 });
    throwIfAborted(signal);
    const parsed = JSON.parse(String(stdout || "{}"));
    const pages = Array.isArray(parsed.pages) ? parsed.pages : [];
    const markdown = pages.map((page) => `## Page ${Number(page.page)}\n\n${String(page.text || "").trim()}`).join("\n\n");
    const textChars = meaningfulText(pages.map((page) => page.text).join("")).length;
    if (textChars < 80) return Result.fail("PDFium 文本层内容过少");
    return Result.ok({ engine: "pypdfium2", markdown, pages, pageCount: Number(parsed.pageCount || pages.length || 0) || null });
  } catch (error) {
    if (signal?.aborted || error.name === "AbortError") throw error;
    return Result.fail(error.message || String(error));
  }
}

module.exports = {
  createPdfParseLoadParameters,
  extractPdfTextWithPdfParse,
  extractPdfTextWithPdfium
};
