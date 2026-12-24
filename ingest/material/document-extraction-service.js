const { documentExtractionInputRevision } = require("./document-extraction-input.js");
const { createDocumentInputReader } = require("./document-input-reader.js");
const { Result } = require("../../shared/result.js");
const { OFFICE_PACKAGE_DEFAULT_LIMITS, DOCUMENT_INPUT_DEFAULT_MAX_BYTES } = require("../../shared/resource-limit-contracts.js");
const { executeChildProcess } = require("../../shared/child-process-executor.js");
const { throwIfAborted } = require("../../storage/jobs/job-abort.js");
const { extractLegacyWordFile } = require("./legacy-word-extraction.js");
const { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createDoclingLoader } = require("../../document-loaders/docling-loader.js");
const { resolvePythonExecutable } = require("../../shared/python-executable-resolver.js");
const {
  decodeXmlEntities,
  unzipEntries
} = require("./office-open-xml-package.js");
const {
  extractPdfTextWithPdfParse
} = require("./pdf-text-extraction-service.js");
const {
  createPdfOcrExtractionService
} = require("./pdf-ocr-extraction-service.js");
const {
  inspectPdfTextQuality
} = require("./pdf-text-quality-service.js");
const {
  extractPdfDocument
} = require("./pdf-document-extraction-service.js");
const {
  extractPptxFallback
} = require("./pptx-fallback-extraction-service.js");

function createDocumentExtractionService({
  readRuntimeEnv = () => undefined,
  textutilPath = "/usr/bin/textutil",
  pythonPath = resolvePythonExecutable({
    configuredPaths: [
      readRuntimeEnv("PYTHON_BIN"),
      readRuntimeEnv("PYTHON")
    ]
  }),
  pdfTextExtractor = extractPdfTextWithPdfParse,
  pdfOcrExtractor = createPdfOcrExtractionService(),
  pdfTextQualityInspector = inspectPdfTextQuality,
  doclingLoader = createDoclingLoader(),
  pptxFallbackExtractor = extractPptxFallback,
  executeFile = executeChildProcess,
  officePackageLimits = OFFICE_PACKAGE_DEFAULT_LIMITS,
  maxInputBytes = DOCUMENT_INPUT_DEFAULT_MAX_BYTES,
  readDocumentInput = createDocumentInputReader({ maxBytes: maxInputBytes })
} = {}) {
  async function extractFile(payload) {
    throwIfAborted(payload.signal);
    const filename = sanitizeFilename(payload.filename || "uploaded-file");
    const mime = String(payload.mime || "").toLowerCase();
    const input = await readDocumentInput(payload);
    if (!input.ok) return input;
    const buffer = input.buffer;
    throwIfAborted(payload.signal);
    if (!buffer.length) return Result.fail("文件内容为空");
    const inputRevision = documentExtractionInputRevision({ ...payload, filename, mime }, buffer, { pythonPath, textutilPath, ocrRevision: pdfOcrExtractor.getRevision?.(), officePackageLimits });
    if (payload.expectedInputRevision && payload.expectedInputRevision !== inputRevision) return Result.fail("文件输入已变化，停止使用旧解析版本", { code: "DOCUMENT_EXTRACTION_INPUT_CHANGED" });
    const stagedPath = payload.stagedPath || await stageUploadedFile({ filename, buffer, signal: payload.signal });
    throwIfAborted(payload.signal);

    const ext = path.extname(filename).toLowerCase();
    if (isPlainTextFile(ext, mime)) {
      return buildSuccess(filename, buffer.toString("utf8"), "plain-text", [], stagedPath, { preserveMarkdown: isMarkdownFile(ext, mime) });
    }

    const tempDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-extract-"));
    const inputPath = path.join(tempDir, filename);
    try {
      throwIfAborted(payload.signal);
      await writeFile(inputPath, buffer, { signal: payload.signal });
      throwIfAborted(payload.signal);
      if (isPdfFile(ext, mime)) {
        return await extractPdfDocument({
          readRuntimeEnv,
          filename,
          inputPath,
          buffer,
          stagedPath,
          tempDir,
          doclingLoader,
          pythonPath,
          pdfTextExtractor,
          pdfOcrExtractor,
          pdfTextQualityInspector,
          buildSuccess,
          collectExtractedAssets,
          preservePdfPages: payload.preservePdfPages === true,
          preferDoclingText: payload.preferDoclingText === true,
          doclingTimeoutMs: payload.doclingTimeoutMs,
          extractPdfFigures: payload.extractPdfFigures !== false,
          forceFullPageOcr: payload.forceFullPageOcr === true,
          signal: payload.signal,
          extractionContext: payload.extractionContext,
          onProgress: payload.onProgress
        });
      }
      if (isDoclingFile(ext, mime)) {
        const doclingResult = await extractDoclingCompatibleFile({
          filename,
          inputPath,
          buffer,
          stagedPath,
          tempDir,
          ext,
          mime,
          doclingLoader,
          pptxFallbackExtractor,
          officePackageLimits,
          signal: payload.signal
        });
        if (doclingResult) return doclingResult;
      }
      if (isLegacyWordFallbackFile(ext, mime)) {
        return await extractLegacyWordFile({ filename, inputPath, stagedPath, tempDir, ext, textutilPath,
          signal: payload.signal, executeFile, buildSuccess });
      }
      return Result.fail(`暂不支持该文件类型：${ext || mime || filename}`);
    } catch (error) {
      if (payload.signal?.aborted || error.name === "AbortError") throw error;
      return Result.fail(`文件解析失败：${error.message}`, { code: error.code });
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }

  async function describeInput(payload) {
    throwIfAborted(payload.signal);
    const input = await readDocumentInput(payload);
    if (!input.ok) return input;
    const buffer = input.buffer;
    throwIfAborted(payload.signal);
    if (!buffer.length) return Result.fail("文件内容为空或不可读", { code: "DOCUMENT_EXTRACTION_INPUT_UNAVAILABLE" });
    return Result.ok({ inputRevision: documentExtractionInputRevision({ ...payload,
      filename: sanitizeFilename(payload.filename || "uploaded-file"), mime: String(payload.mime || "").toLowerCase()
    }, buffer, { pythonPath, textutilPath, ocrRevision: pdfOcrExtractor.getRevision?.(), officePackageLimits }) });
  }
  return { extractFile, describeInput };
}

async function extractDoclingCompatibleFile({
  filename,
  inputPath,
  buffer,
  stagedPath,
  tempDir,
  ext,
  mime,
  doclingLoader,
  pptxFallbackExtractor,
  officePackageLimits,
  signal
}) {
  const assetsDir = path.join(tempDir, "assets");
  const extracted = await doclingLoader.load(inputPath, { assetsDir, signal });
  throwIfAborted(signal);
  if (extracted.ok) {
    return buildSuccess(filename, extracted.markdown, extracted.engine, await collectExtractedAssets(assetsDir, { signal }), stagedPath);
  }
  if (isPptxFile(ext, mime)) {
    const fallback = await pptxFallbackExtractor(buffer, assetsDir, { signal, limits: officePackageLimits });
    throwIfAborted(signal);
    if (fallback.ok) {
      return buildSuccess(filename, fallback.markdown, fallback.engine, await collectExtractedAssets(assetsDir, { signal }), stagedPath, {
        preserveMarkdown: true
      });
    }
    throw Object.assign(new Error(`${extracted.error}；${fallback.error}`), { code: fallback.code });
  }
  if (isDocxFile(ext, mime)) {
    const fallback = await extractDocxFallback(buffer, assetsDir, { signal, limits: officePackageLimits });
    throwIfAborted(signal);
    if (fallback.ok) return buildSuccess(filename, fallback.markdown, fallback.engine, await collectExtractedAssets(assetsDir, { signal }), stagedPath);
    throw Object.assign(new Error(`${extracted.error}；${fallback.error}`), { code: fallback.code });
  }
  if (!isLegacyWordFallbackFile(ext, mime)) throw new Error(extracted.error);
  return null;
}

async function stageUploadedFile({ filename, buffer, signal }) {
  throwIfAborted(signal);
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const dir = path.join(process.cwd(), "data", "uploads", date);
  await mkdir(dir, { recursive: true });
  const safe = sanitizeFilename(filename);
  const unique = Date.now() + "-" + Math.random().toString(36).slice(2, 8) + "-" + safe;
  const filePath = path.join(dir, unique);
  throwIfAborted(signal);
  await writeFile(filePath, buffer, { signal });
  return filePath;
}

function buildSuccess(filename, text, engine, assets = [], stagedPath = "", options = {}) {
  const markdown = options.preserveMarkdown ? preserveMarkdownText(text) : textToMarkdown(text);
  if (!markdown.trim()) return Result.fail("未能从文件中抽取到可用文本");
  return {
    ok: true,
    filename,
    engine,
    markdown,
    text: markdown,
    length: markdown.length,
    assets,
    figures: options.figures || [],
    pageCount: Number(options.pageCount || 0) || null,
    fallbackTextEngine: options.fallbackTextEngine || "",
    provenancePages: Number(options.provenancePages || 0),
    stagedPath
  };
}

async function collectExtractedAssets(assetsDir, { signal } = {}) {
  const assets = [];
  async function walk(dir, prefix = "") {
    throwIfAborted(signal);
    let items = [];
    try {
      items = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      throwIfAborted(signal);
      const absolutePath = path.join(dir, item.name);
      const relativePath = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.isDirectory()) {
        await walk(absolutePath, relativePath);
        continue;
      }
      if (!item.isFile() || !isSupportedAssetFile(item.name)) continue;
      const info = await stat(absolutePath);
      if (info.size > 10 * 1024 * 1024) continue;
      const buffer = await readFile(absolutePath, { signal });
      throwIfAborted(signal);
      assets.push({
        path: `assets/${relativePath}`,
        filename: item.name,
        mime: mimeTypeForAsset(item.name),
        size: info.size,
        dataBase64: buffer.toString("base64")
      });
    }
  }
  await walk(assetsDir);
  throwIfAborted(signal);
  return assets;
}

function textToMarkdown(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/\u0000/g, "")
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((line) => /^#{1,6}\s/.test(line) || /^[-*]\s/.test(line) || /^\d+\.\s/.test(line) ? line : line)
    .join("\n\n");
}

function preserveMarkdownText(text) {
  return String(text || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .trim();
}

function isMarkdownFile(ext, mime) {
  return [".md", ".markdown"].includes(ext) || /markdown/.test(mime);
}

function isPlainTextFile(ext, mime) {
  return [".txt", ".md", ".markdown", ".csv", ".json"].includes(ext) || mime.startsWith("text/");
}

function isWordLikeFile(ext, mime) {
  return [".doc", ".docx", ".rtf", ".odt"].includes(ext) ||
    /word|officedocument|rtf|opendocument/.test(mime);
}

function isPdfFile(ext, mime) {
  return ext === ".pdf" || mime === "application/pdf";
}

function isPresentationFile(ext, mime) {
  return [".ppt", ".pptx"].includes(ext) || /powerpoint|presentation/.test(mime);
}

function isDocxFile(ext, mime) {
  return ext === ".docx" || mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
}

function isPptxFile(ext, mime) {
  return ext === ".pptx" || mime === "application/vnd.openxmlformats-officedocument.presentationml.presentation";
}

function isDoclingFile(ext, mime) {
  return isPdfFile(ext, mime) || isWordLikeFile(ext, mime) || isPresentationFile(ext, mime)
    || [".xlsx", ".html", ".htm"].includes(ext);
}

function isLegacyWordFallbackFile(ext, mime) {
  return [".doc", ".rtf", ".odt"].includes(ext) ||
    (/word|rtf|opendocument/.test(mime) && ext !== ".docx");
}

function sanitizeFilename(value) {
  const name = path.basename(String(value || "uploaded-file")).replace(/[\/\\:*?"<>|]/g, "_");
  return name || "uploaded-file";
}

function isSupportedAssetFile(filename) {
  return [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"].includes(path.extname(filename).toLowerCase());
}

function mimeTypeForAsset(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".gif") return "image/gif";
  if (ext === ".webp") return "image/webp";
  if (ext === ".svg") return "image/svg+xml";
  return "image/png";
}

async function extractDocxFallback(buffer, assetsDir, { signal, limits } = {}) {
  try {
    throwIfAborted(signal);
    const entries = unzipEntries(buffer, { signal, limits });
    const documentXml = entries.get("word/document.xml");
    if (!documentXml) return Result.fail("DOCX 中缺少 word/document.xml");
    const paragraphs = extractDocxParagraphs(documentXml.toString("utf8"));
    const imageMarkdown = [];
    for (const [name, content] of entries.entries()) {
      throwIfAborted(signal);
      if (!name.startsWith("word/media/") || !isSupportedAssetFile(name)) continue;
      const filename = path.basename(name);
      await mkdir(assetsDir, { recursive: true });
      throwIfAborted(signal);
      await writeFile(path.join(assetsDir, filename), content, { signal });
      imageMarkdown.push(`![${filename}](assets/${filename})`);
    }
    throwIfAborted(signal);
    const markdown = [...paragraphs, ...imageMarkdown].filter(Boolean).join("\n\n");
    if (!markdown.trim()) return Result.fail("DOCX fallback 未抽取到文本");
    return { ok: true, engine: "docx-xml-fallback", markdown };
  } catch (error) {
    if (signal?.aborted || error.name === "AbortError") throw error;
    return Result.fail(`DOCX fallback 解析失败：${error.message}`, { code: error.code });
  }
}

function extractDocxParagraphs(xml) {
  return String(xml || "")
    .split(/<w:p(?:\s[^>]*)?>/)
    .map((part) => part.split("</w:p>")[0] || "")
    .map(extractDocxParagraphText)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function extractDocxParagraphText(xml) {
  return String(xml || "")
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:br\/>/g, "\n")
    .replace(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g, (_, value) => decodeXmlEntities(value))
    .replace(/<[^>]+>/g, "");
}

module.exports = {
  createDocumentExtractionService,
  textToMarkdown,
  collectExtractedAssets,
  extractDocxParagraphs
};
